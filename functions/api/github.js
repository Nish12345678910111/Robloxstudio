import { getUserOrThrow } from "../_lib/auth.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import {
  createGitHubConnectorService,
  GitHubConnectorError,
  verifyGitHubWebhookSignature,
} from "../_lib/github-connector.js";

const STATE_COOKIE = "nish_github_connect_state";
const JSON_BODY_LIMIT = 8 * 1024;
const WEBHOOK_BODY_LIMIT = 1_000_000;
const GENERIC_FAILURE = "The GitHub connector could not complete this request. Please try again.";

function cookieValue(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(separator + 1).trim()); } catch { return ""; }
  }
  return "";
}

function stateCookie(value, maxAge = 600) {
  return `${STATE_COOKIE}=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Lax; Path=/api/github; Max-Age=${maxAge}`;
}

function noStoreHeaders(extra = {}) {
  return { "cache-control": "no-store, no-cache, must-revalidate", "x-content-type-options": "nosniff", ...extra };
}

function errorResponse(error) {
  if (error instanceof GitHubConnectorError) {
    const headers = noStoreHeaders();
    if (error.status === 429 && Number.isFinite(Number(error.retryAfterSeconds))) headers["retry-after"] = String(Math.max(1, Math.floor(error.retryAfterSeconds)));
    return json({ ok: false, error: error.message, code: error.code }, error.status, headers);
  }
  return json({ ok: false, error: GENERIC_FAILURE, code: "GITHUB_CONNECTOR_UNAVAILABLE" }, 503, noStoreHeaders());
}

async function authenticatedUser(request, env, getUserImpl) {
  try {
    const user = await getUserImpl(request, env);
    return user?.id ? user : null;
  } catch {
    throw new GitHubConnectorError("Account verification is temporarily unavailable. Please try again shortly.", 503, "GITHUB_ACCOUNT_CHECK_UNAVAILABLE");
  }
}

async function readJson(request) {
  let raw;
  try { raw = await readLimitedBody(request, JSON_BODY_LIMIT); }
  catch (error) {
    const tooLarge = error instanceof RangeError;
    throw new GitHubConnectorError(tooLarge ? "GitHub connector request is too large." : "GitHub connector request is invalid.", tooLarge ? 413 : 400, "GITHUB_REQUEST_INVALID");
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new GitHubConnectorError("GitHub connector request is invalid.", 400, "GITHUB_REQUEST_INVALID"); }
}

function redirect(location, cookies = []) {
  const headers = new Headers(noStoreHeaders({ location }));
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  headers.set("referrer-policy", "no-referrer");
  return new Response(null, { status: 303, headers });
}

export function createGitHubHandlers({
  serviceFactory = env => createGitHubConnectorService({ env }),
  getUserImpl = getUserOrThrow,
} = {}) {
  async function dispatch(request, env = {}, parts = [], method = request.method.toUpperCase()) {
    const path = Array.isArray(parts) ? parts.map(String) : [];
    const route = path.join("/");
    const service = serviceFactory(env);

    if (route === "webhook") {
      if (method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405, noStoreHeaders({ allow: "POST" }));
      const secret = String(env.GITHUB_APP_WEBHOOK_SECRET || "");
      if (!secret) return json({ ok: false, error: "GitHub webhook verification is not configured." }, 503, noStoreHeaders());
      let rawBody;
      try { rawBody = await readLimitedBody(request, WEBHOOK_BODY_LIMIT); }
      catch (error) {
        const tooLarge = error instanceof RangeError;
        return json({ ok: false, error: tooLarge ? "GitHub webhook payload is too large." : "Invalid GitHub webhook payload." }, tooLarge ? 413 : 400, noStoreHeaders());
      }
      if (!verifyGitHubWebhookSignature(rawBody, request.headers.get("x-hub-signature-256"), secret)) {
        return json({ ok: false, error: "GitHub webhook signature is invalid." }, 401, noStoreHeaders());
      }
      let payload;
      try { payload = JSON.parse(rawBody); }
      catch { return json({ ok: false, error: "Invalid GitHub webhook payload." }, 400, noStoreHeaders()); }
      const event = String(request.headers.get("x-github-event") || "").slice(0, 80);
      try {
        await service.handleWebhook({ event, payload });
        return json({ ok: true }, 202, noStoreHeaders());
      } catch { return json({ ok: false, error: "GitHub webhook could not be processed." }, 503, noStoreHeaders()); }
    }

    if (method === "GET" && route === "connect") {
      try {
        const user = await authenticatedUser(request, env, getUserImpl);
        if (!user) return json({ ok: false, error: "Sign in to connect GitHub." }, 401, noStoreHeaders());
        const result = await service.startConnect(user.id);
        const headers = new Headers(noStoreHeaders({ location: result.url, "referrer-policy": "no-referrer" }));
        headers.append("set-cookie", stateCookie(result.state));
        return new Response(null, { status: 302, headers });
      } catch (error) { return errorResponse(error); }
    }

    if (method === "GET" && route === "callback") {
      try {
        const user = await authenticatedUser(request, env, getUserImpl);
        if (!user) return json({ ok: false, error: "Sign in to finish connecting GitHub." }, 401, noStoreHeaders());
        const url = new URL(request.url);
        const setupAction = url.searchParams.get("setup_action");
        if (!["install", "update"].includes(setupAction)) throw new GitHubConnectorError("GitHub did not complete the App installation. Start Connect again.", 400, "GITHUB_SETUP_ACTION_INVALID");
        await service.completeConnect(user.id, {
          state: url.searchParams.get("state") || "",
          stateCookie: cookieValue(request, STATE_COOKIE),
          installationId: url.searchParams.get("installation_id") || "",
        });
        return redirect("/nishaichat?github=connected", [stateCookie("", 0)]);
      } catch (error) {
        const response = errorResponse(error);
        response.headers.append("set-cookie", stateCookie("", 0));
        return response;
      }
    }

    let user;
    try { user = await authenticatedUser(request, env, getUserImpl); }
    catch (error) { return errorResponse(error); }
    if (!user) return json({ ok: false, error: "Sign in to use the GitHub connector." }, 401, noStoreHeaders());

    if (method === "GET" && route === "status") {
      try { return json(await service.getStatus(user.id), 200, noStoreHeaders()); }
      catch (error) { return errorResponse(error); }
    }
    if (method === "GET" && route === "approvals") {
      try { return json(await service.listPendingApprovals(user.id), 200, noStoreHeaders()); }
      catch (error) { return errorResponse(error); }
    }
    if (method === "GET" && route === "activity") {
      try { return json(await service.listActivity(user.id), 200, noStoreHeaders()); }
      catch (error) { return errorResponse(error); }
    }
    if (method === "GET" && route === "policies") {
      try { return json(await service.listWritePolicies(user.id), 200, noStoreHeaders()); }
      catch (error) { return errorResponse(error); }
    }

    if (["POST", "PATCH", "DELETE"].includes(method) && !sameOrigin(request)) {
      return json({ ok: false, error: "Request blocked." }, 403, noStoreHeaders());
    }
    if (method === "POST" && route === "repository") {
      try {
        const body = await readJson(request);
        return json(await service.selectRepository(user.id, body.repositoryId), 200, noStoreHeaders());
      } catch (error) { return errorResponse(error); }
    }
    if (method === "POST" && route === "repository-access") {
      try {
        const body = await readJson(request);
        return json(await service.setRepositoryAccess(user.id, body.repositoryId, body.allowed), 200, noStoreHeaders());
      } catch (error) { return errorResponse(error); }
    }
    if (method === "POST" && route === "policies/revoke") {
      try {
        const body = await readJson(request);
        return json(await service.removeWritePolicy(user.id, body.policyId), 200, noStoreHeaders());
      } catch (error) { return errorResponse(error); }
    }
    if (method === "POST" && route === "disconnect") {
      try { return json(await service.disconnect(user.id), 200, noStoreHeaders()); }
      catch (error) { return errorResponse(error); }
    }
    if (method === "POST" && route === "approvals") {
      try {
        const body = await readJson(request);
        const result = await service.decideProposal(user.id, body.proposalId, body.decision);
        const status = result.status === "failed" ? 502 : 200;
        return json(result, status, noStoreHeaders());
      } catch (error) { return errorResponse(error); }
    }
    return json({ ok: false, error: "Not found." }, 404, noStoreHeaders());
  }

  return Object.freeze({ dispatch });
}

const defaultHandlers = createGitHubHandlers();
export function dispatchGitHubRequest(request, env, parts, method = request.method.toUpperCase()) {
  return defaultHandlers.dispatch(request, env, parts, method);
}
