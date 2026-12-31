import { getUserOrThrow } from "../_lib/auth.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import { hasValidDatabaseConnectionKey } from "../_lib/connection-key.js";
import { createVercelConnectorService, VercelConnectorError } from "../_lib/vercel-connector.js";

const JSON_BODY_LIMIT = 96 * 1024;
const GENERIC_FAILURE = "The Vercel connector could not complete this request. Please try again.";

function noStoreHeaders(extra = {}) {
  return { "cache-control": "no-store, no-cache, must-revalidate", "x-content-type-options": "nosniff", ...extra };
}

function cookieValue(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return "";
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

function errorResponse(error) {
  if (error instanceof VercelConnectorError) {
    const headers = noStoreHeaders();
    if (error.status === 429 && Number.isFinite(Number(error.retryAfterSeconds))) headers["retry-after"] = String(Math.max(1, Math.floor(error.retryAfterSeconds)));
    return json({ ok: false, error: error.message, code: error.code }, error.status, headers);
  }
  return json({ ok: false, error: GENERIC_FAILURE, code: "VERCEL_CONNECTOR_UNAVAILABLE" }, 503, noStoreHeaders());
}

async function readJson(request) {
  let raw;
  try { raw = await readLimitedBody(request, JSON_BODY_LIMIT); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    throw new VercelConnectorError(tooLarge ? "Vercel connector request is too large." : "Vercel connector request is invalid.", tooLarge ? 413 : 400, "VERCEL_REQUEST_INVALID");
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new VercelConnectorError("Vercel connector request is invalid.", 400, "VERCEL_REQUEST_INVALID"); }
}

export function createVercelHandlers({
  serviceFactory = env => createVercelConnectorService({ env }),
  getUserImpl = getUserOrThrow,
} = {}) {
  async function dispatch(request, env = {}, parts = [], method = request.method.toUpperCase()) {
    const route = (Array.isArray(parts) ? parts : []).map(String).join("/");
    if (!["GET", "POST"].includes(method)) return json({ ok: false, error: "Method not allowed." }, 405, noStoreHeaders({ allow: "GET, POST" }));
    if (method === "POST" && !sameOrigin(request)) return json({ ok: false, error: "Request blocked." }, 403, noStoreHeaders());
    let user;
    try { user = await getUserImpl(request, env); }
    catch { return json({ ok: false, error: "Account verification is temporarily unavailable. Please try again shortly." }, 503, noStoreHeaders()); }
    if (!user?.id) return json({ ok: false, error: "Sign in to use the Vercel connector." }, 401, noStoreHeaders());
    let service;
    try {
      const sharedService = serviceFactory(env);
      service = typeof sharedService?.forUser === "function" ? sharedService.forUser(user.id) : sharedService;
    } catch (error) { return errorResponse(error); }

    if (method === "GET" && route === "callback") {
      const callbackUrl = new URL(request.url);
      const browserOrigin = publicCallbackOrigin(request, env, callbackUrl.origin);
      const configuredRedirect = String(env?.VERCEL_OAUTH_REDIRECT_URI || "").trim();
      let callbackMatches = false;
      try {
        const expected = new URL(configuredRedirect);
        callbackMatches = expected.origin === browserOrigin && expected.pathname === callbackUrl.pathname;
      } catch {}
      let installationNext = null;
      try {
        const candidate = new URL(callbackUrl.searchParams.get("next") || "", "https://vercel.com");
        if (candidate.origin === "https://vercel.com" && candidate.pathname.startsWith("/integrations/") && !candidate.username && !candidate.password && !candidate.hash) installationNext = candidate;
      } catch {}
      const redirectResult = (result, finishInstallation = false) => {
        const target = finishInstallation && installationNext ? installationNext : new URL("/nishaichat", browserOrigin);
        if (!(finishInstallation && installationNext)) target.searchParams.set("vercel", result);
        return new Response(null, { status: 303, headers: noStoreHeaders({
          location: target.toString(),
          "referrer-policy": "no-referrer",
          "set-cookie": "vercel_connect_state=; Path=/api/vercel/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
        }) });
      };
      const cookieState = cookieValue(request, "vercel_connect_state");
      const queryState = callbackUrl.searchParams.get("state") || "";
      if (!callbackMatches || !cookieState || (queryState && queryState !== cookieState)) return redirectResult("error");
      try {
        await service.completeConnection(user.id, {
          state: cookieState,
          code: callbackUrl.searchParams.get("code") || "",
          error: callbackUrl.searchParams.get("error") || "",
        });
        return redirectResult("connected", true);
      } catch (error) {
        return redirectResult(error?.code === "VERCEL_OAUTH_CANCELLED" ? "cancelled" : "error");
      }
    }

    try {
      if (method === "POST" && route === "connect") {
        const result = await service.beginConnection(user.id);
        const authorizeUrl = new URL(result?.authorizeUrl || "");
        const state = authorizeUrl.searchParams.get("state") || "";
        if (authorizeUrl.origin !== "https://vercel.com" || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw new VercelConnectorError("Vercel authorization link could not be created safely.", 503, "VERCEL_OAUTH_START_FAILED");
        return json(result, 200, noStoreHeaders({ "set-cookie": `vercel_connect_state=${state}; Path=/api/vercel/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax` }));
      }
      if (method === "POST" && route === "disconnect") return json(await service.disconnectAccount(user.id), 200, noStoreHeaders());
      if (method === "GET" && route === "status") return json(await service.getStatus(user.id), 200, noStoreHeaders());
      if (method === "GET" && route === "approvals") return json(await service.listPendingApprovals(user.id), 200, noStoreHeaders());
      if (method === "GET" && route === "activity") return json(await service.listActivity(user.id), 200, noStoreHeaders());
      if (method === "GET" && route === "policies") return json(await service.listWritePolicies(user.id), 200, noStoreHeaders());
      if (method === "POST" && route === "approvals") {
        const body = await readJson(request);
        const result = await service.decideProposal(user.id, body.proposalId, body.decision, body.environmentValue);
        return json(result, result.status === "failed" ? 502 : 200, noStoreHeaders());
      }
      if (method === "POST" && route === "policies/revoke") {
        const body = await readJson(request);
        return json(await service.removeWritePolicy(user.id, body.policyId), 200, noStoreHeaders());
      }
      return json({ ok: false, error: "Not found." }, 404, noStoreHeaders());
    } catch (error) { return errorResponse(error); }
  }
  return Object.freeze({ dispatch });
}

const defaultHandlers = createVercelHandlers();
export function dispatchVercelRequest(request, env, parts, method = request.method.toUpperCase()) {
  return defaultHandlers.dispatch(request, env, parts, method);
}
