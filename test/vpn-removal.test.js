import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const productionFiles = [
  "../functions/api/auth.js",
  "../functions/api/me.js",
  "../functions/api/phones.js",
  "../functions/api/phones/[id].js",
  "../functions/api/users.js",
  "../functions/api/push.js",
  "../functions/api/message-requests.js",
  "../functions/api/friends.js",
  "../functions/api/chat.js",
  "../functions/api/ai-chat.js",
  "../cloudflare-pages/src/main.jsx",
  "../cloudflare-pages/src/shared/Login.jsx",
  "../cloudflare-pages/src/shared/PhoneRoute.jsx",
];

test("production API routes and pages do not classify or block VPN/proxy connections", () => {
  const blockedPatterns = /vpnBlocked|VPN_MSG|ip-api\.com|vpn\s*:\s*true|data\.vpn|state\.vpn|VPN detected|turn off your VPN/i;
  for (const relativePath of productionFiles) {
    const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
    assert.doesNotMatch(source, blockedPatterns, `${relativePath} should not classify or block VPN/proxy use`);
  }
  assert.equal(existsSync(new URL("../functions/_lib/netguard.js", import.meta.url)), false, "the IP reputation VPN detector is removed");
});
