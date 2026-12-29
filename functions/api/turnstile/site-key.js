import { json } from "../../_lib/http.js";
import { getTurnstileSiteKey } from "../../_lib/turnstile.js";

export function onRequestGet({ env = {} } = {}) {
  const siteKey = getTurnstileSiteKey(env);
  if (!siteKey) {
    return json({ error: "Security verification is temporarily unavailable." }, 503, {
      "cache-control": "no-store, max-age=0",
    });
  }
  return json({ siteKey }, 200, { "cache-control": "no-store, max-age=0" });
}
