import { createHash, timingSafeEqual } from "node:crypto";
import { dbConfigured } from "../_lib/auth.js";
import { getPhoneRowById } from "../_lib/db.js";
import { json } from "../_lib/http.js";
import { Buffer } from "node:buffer";

const RUN = Object.freeze({ action: "run" });
const TOKEN_HEX_RE = /^[a-f0-9]{64}$/i;
const PHONE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function validPhoneToken(token, password) {
  if (typeof token !== "string" || !TOKEN_HEX_RE.test(token) || typeof password !== "string" || !password) return false;
  const expected = createHash("sha256").update(password, "utf8").digest();
  const supplied = Buffer.from(token, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function createPhoneDirectiveHandler({
  dbConfiguredImpl = dbConfigured,
  getPhoneRowByIdImpl = getPhoneRowById,
} = {}) {
  return async function onRequestGet({ request, env }) {
    try {
      const id = new URL(request.url).searchParams.get("id") || "";
      if (!PHONE_ID_RE.test(id) || !dbConfiguredImpl(env)) return json(RUN, 200, { "cache-control": "no-store" });

      let row;
      try { row = await getPhoneRowByIdImpl(id, env); }
      catch { return json(RUN, 200, { "cache-control": "no-store" }); }

      // Unknown IDs, absent/invalid tokens, and ordinary active rows all have
      // the same public response. Only a matching per-phone token can receive
      // a stop directive for a row that is being deleted.
      const token = request.headers.get("x-phone-token") || "";
      if (!row || !validPhoneToken(token, row.phone_password)) {
        return json(RUN, 200, { "cache-control": "no-store" });
      }
      if (["deleting", "deleted"].includes(String(row.status || "").toLowerCase())) {
        return json({ action: "stop" }, 200, { "cache-control": "no-store" });
      }
      return json(RUN, 200, { "cache-control": "no-store" });
    } catch {
      // Fail open: an API hiccup never kills a running phone.
      return json(RUN, 200, { "cache-control": "no-store" });
    }
  };
}

export const onRequestGet = createPhoneDirectiveHandler();
