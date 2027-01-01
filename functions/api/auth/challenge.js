import { clientIp, json, sameOrigin } from "../../_lib/http.js";
import { sessionSecretConfigured } from "../../_lib/auth.js";
import { createAuthProofChallenge } from "../../_lib/auth-proof-of-work.js";

export function onRequestGet({ request, env = {} } = {}) {
  if (!request || !sameOrigin(request)) return json({ error: "Request blocked." }, 403, { "cache-control": "no-store, max-age=0" });
  let action = "";
  try { action = new URL(request.url).searchParams.get("action") || ""; } catch {}
  if (action !== "login" && action !== "signup") {
    return json({ error: "Invalid verification request." }, 400, { "cache-control": "no-store, max-age=0" });
  }
  if (!sessionSecretConfigured(env)) {
    return json({ error: "Browser security verification is temporarily unavailable." }, 503, { "cache-control": "no-store, max-age=0" });
  }

  const challenge = createAuthProofChallenge({ action, remoteIp: clientIp(request, env), env });
  if (!challenge) {
    return json({ error: "Browser security verification is temporarily unavailable." }, 503, { "cache-control": "no-store, max-age=0" });
  }
  return json(challenge, 200, { "cache-control": "no-store, max-age=0" });
}
