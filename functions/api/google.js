import { getUserOrThrow } from "../_lib/auth.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import { hasValidDatabaseConnectionKey } from "../_lib/connection-key.js";
import { createGoogleWorkspaceConnectorService, GoogleWorkspaceConnectorError } from "../_lib/google-workspace-connector.js";

const STATE_COOKIE = "nish_google_connect_state";
const JSON_BODY_LIMIT = 8 * 1024;
const GENERIC_FAILURE = "The Google Workspace connector could not complete this request. Please try again.";

function cookieValue(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(separator + 1).trim()); } catch { return ""; }
  }
  return "";
}

function noStoreHeaders(extra = {}) {
  return { "cache-control": "no-store, no-cache, must-revalidate", "x-content-type-options": "nosniff", ...extra };
}

function clearStateCookie() {
  return `${STATE_COOKIE}=; Path=/api/google/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

function publicCallbackOrigin(request, env, fallback) {
  if (request.headers.get("x-ncp-api-proxy") !== "cloudflare-pages"
    || !hasValidDatabaseConnectionKey(request.headers.get("x-database-connection-key"), String(env?.DATABASE_CONNECTION_KEY || ""))) return fallback;
  try {
    const candidate = new URL(request.headers.get("x-ncp-public-origin") || "");
    if (candidate.protocol !== "https:" || candidate.username || candidate.password
      || candidate.pathname !== "/" || candidate.search || candidate.hash) return fallback;
    return candidate.origin;
  } catch { return fallback; }
}

function redirectToChat(origin, result) {
  const target = new URL("/nishaichat", origin);
  target.searchParams.set("google", result);
  return new Response(null, { status: 303, headers: noStoreHeaders({
    location: target.toString(),
    "referrer-policy": "no-referrer",
    "set-cookie": clearStateCookie(),
  }) });
}

function errorResponse(error) {
  if (error instanceof GoogleWorkspaceConnectorError) {
    const headers = noStoreHeaders();
    if (error.status === 429 && Number.isFinite(Number(error.retryAfterSeconds))) headers["retry-after"] = String(Math.max(1, Math.floor(error.retryAfterSeconds)));
    return json({ ok: false, error: error.message, code: error.code }, error.status, headers);
  }
  return json({ ok: false, error: GENERIC_FAILURE, code: "GOOGLE_WORKSPACE_CONNECTOR_UNAVAILABLE" }, 503, noStoreHeaders());
}

async function readJson(request) {
  let raw;
  try { raw = await readLimitedBody(request, JSON_BODY_LIMIT); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    throw new GoogleWorkspaceConnectorError(tooLarge ? "Google Workspace connector request is too large." : "Google Workspace connector request is invalid.", tooLarge ? 413 : 400, "GOOGLE_REQUEST_INVALID");
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new GoogleWorkspaceConnectorError("Google Workspace connector request is invalid.", 400, "GOOGLE_REQUEST_INVALID"); }
}

export function createGoogleWorkspaceHandlers({
  serviceFactory = env => createGoogleWorkspaceConnectorService({ env }),
  getUserImpl = getUserOrThrow,
} = {}) {
  async function dispatch(request, env = {}, parts = [], method = request.method.toUpperCase()) {
    const route = (Array.isArray(parts) ? parts : []).map(String).join("/");
    if (!["GET", "POST"].includes(method)) return json({ ok: false, error: "Method not allowed." }, 405, noStoreHeaders({ allow: "GET, POST" }));
    if (method === "POST" && !sameOrigin(request)) return json({ ok: false, error: "Request blocked." }, 403, noStoreHeaders());
    let user;
    try { user = await getUserImpl(request, env); }
    catch { return json({ ok: false, error: "Account verification is temporarily unavailable. Please try again shortly." }, 503, noStoreHeaders()); }
    if (!user?.id) return json({ ok: false, error: "Sign in to use the Google Workspace connector." }, 401, noStoreHeaders());
    let service;
    try {
      const sharedService = serviceFactory(env);
      service = typeof sharedService?.forUser === "function" ? sharedService.forUser(user.id) : sharedService;
    } catch (error) { return errorResponse(error); }

    if (method === "GET" && route === "callback") {
      const callbackUrl = new URL(request.url);
      const browserOrigin = publicCallbackOrigin(request, env, callbackUrl.origin);
      const configuredRedirect = String(env?.GOOGLE_OAUTH_REDIRECT_URI || "").trim();
      let callbackMatches = false;
      try {
        const expected = new URL(configuredRedirect);
        callbackMatches = expected.origin === browserOrigin && expected.pathname === callbackUrl.pathname;
      } catch {}
      const cookieState = cookieValue(request, STATE_COOKIE);
      const queryState = callbackUrl.searchParams.get("state") || "";
      if (!callbackMatches || !/^[A-Za-z0-9_-]{43}$/.test(cookieState) || queryState !== cookieState) return redirectToChat(browserOrigin, "error");
      try {
        await service.completeConnection(user.id, {
          state: cookieState,
          code: callbackUrl.searchParams.get("code") || "",
          error: callbackUrl.searchParams.get("error") || "",
        });
        return redirectToChat(browserOrigin, "connected");
      } catch (error) {
        return redirectToChat(browserOrigin, error?.code === "GOOGLE_OAUTH_CANCELLED" ? "cancelled" : "error");
      }
    }

    try {
      if (method === "POST" && (route === "connect" || route === "disconnect")) await readJson(request);
      if (method === "POST" && route === "connect") {
        const result = await service.beginConnection(user.id);
        const authorizeUrl = new URL(result?.authorizeUrl || "");
        const state = authorizeUrl.searchParams.get("state") || "";
        if (authorizeUrl.origin !== "https://accounts.google.com" || authorizeUrl.pathname !== "/o/oauth2/v2/auth" || !/^[A-Za-z0-9_-]{43}$/.test(state)) {
          throw new GoogleWorkspaceConnectorError("Google authorization link could not be created safely.", 503, "GOOGLE_OAUTH_START_FAILED");
        }
        return json(result, 200, noStoreHeaders({ "set-cookie": `${STATE_COOKIE}=${state}; Path=/api/google/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax` }));
      }
      if (method === "POST" && route === "disconnect") return json(await service.disconnectAccount(user.id), 200, noStoreHeaders());
      if (method === "GET" && route === "status") return json(await service.getStatus(user.id), 200, noStoreHeaders());
      if (method === "GET" && route === "approvals") return json(await service.listPendingProposals(user.id), 200, noStoreHeaders());
      if (method === "POST" && route === "approvals") {
        const body = await readJson(request);
        const result = await service.decideProposal(user.id, body.proposalId, body.decision);
        return json(result, result?.ok === false ? 502 : 200, noStoreHeaders());
      }
      if (method === "POST" && route === "policies/revoke") {
        const body = await readJson(request);
        return json(await service.revokeApprovalPolicy(user.id, body.policyScope), 200, noStoreHeaders());
      }
      return json({ ok: false, error: "Not found." }, 404, noStoreHeaders());
    } catch (error) { return errorResponse(error); }
  }
  return Object.freeze({ dispatch });
}

const defaultHandlers = createGoogleWorkspaceHandlers();
export function dispatchGoogleWorkspaceRequest(request, env, parts, method = request.method.toUpperCase()) {
  return defaultHandlers.dispatch(request, env, parts, method);
}
