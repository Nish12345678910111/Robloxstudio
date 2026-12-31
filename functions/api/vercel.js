import { getUserOrThrow } from "../_lib/auth.js";
import { json, readLimitedBody, sameOrigin } from "../_lib/http.js";
import { createVercelConnectorService, VercelConnectorError } from "../_lib/vercel-connector.js";

const JSON_BODY_LIMIT = 96 * 1024;
const GENERIC_FAILURE = "The Vercel connector could not complete this request. Please try again.";

function noStoreHeaders(extra = {}) {
  return { "cache-control": "no-store, no-cache, must-revalidate", "x-content-type-options": "nosniff", ...extra };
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
    if (user.role !== "admin") return json({ ok: false, error: "The shared Vercel connector is available only to an authorized site administrator." }, 403, noStoreHeaders());
    const service = serviceFactory(env);

    try {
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
