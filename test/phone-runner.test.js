import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("phone runner creates a high-entropy private password and gates the viewer", () => {
  const start = read("../scripts/mobile-phone/start.sh");
  const viewer = read("../scripts/mobile-phone/viewer.py");
  assert.match(start, /umask 077/);
  assert.match(start, /openssl rand -hex 16/);
  assert.match(start, /chmod 600 \"\$PW_FILE\"/);
  assert.match(viewer, /if not PASSWORD or not TOKEN/);
  assert.match(viewer, /LOGIN_LIMITER\.accept\(matches\)/);
  assert.match(viewer, /cookie = session_cookie\(\) if set_cookie else None/);
});

test("phone viewer login cooldown and credential-safe screen handoff are covered by Python integration tests", () => {
  const result = spawnSync("python3", ["scripts/mobile-phone/test_viewer_auth.py"], { encoding: "utf8" });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("Cloud Phone no longer exposes a direct noVNC tunnel that bypasses the viewer password gate", () => {
  const start = read("../scripts/mobile-phone/start.sh");
  const savePhone = read("../scripts/mobile-phone/save_phone.py");
  const phonesApi = read("../functions/api/phones.js");
  const phoneByIdApi = read("../functions/api/phones/[id].js");
  const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
  const phoneRoute = read("../cloudflare-pages/src/shared/PhoneRoute.jsx");
  assert.match(start, /cloudflared tunnel --no-autoupdate --url \"http:\/\/127\.0\.0\.1:8081\"/);
  assert.doesNotMatch(start, /cloudflared-novnc|NOVNC_URL|TUNNEL_URL|cloudflared[^\n]*127\.0\.0\.1:6080/);
  assert.match(savePhone, /tunnel_url=NULL/);
  assert.match(phonesApi, /viewerUrl:/);
  assert.doesNotMatch(phonesApi, /tunnelUrl:/);
  assert.match(phoneByIdApi, /tunnel_url: _legacyDirectTunnelUrl/);
  assert.doesNotMatch(dashboard, /p\.tunnelUrl/);
  assert.doesNotMatch(phoneRoute, /phone\.tunnel_url/);
  assert.match(phoneRoute, /const fallback = screen;/);
});

test("Cloud Phone viewer URLs keep the raw password out of query strings and send API tokens in headers", () => {
  const viewer = read("../scripts/mobile-phone/viewer.py");
  const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
  const phoneRoute = read("../cloudflare-pages/src/shared/PhoneRoute.jsx");
  const screenCode = [dashboard, phoneRoute].join("\n");
  assert.doesNotMatch(screenCode, /[?&]password=|searchParams\.set\([\"']password/i);
  assert.match(screenCode, /X-Phone-Token/);
  assert.match(viewer, /handler\.headers\.get\("X-Phone-Token"/);
  assert.match(viewer, /Access-Control-Allow-Headers\", \"Content-Type, X-Phone-Token\"/);
  assert.doesNotMatch(viewer.slice(viewer.indexOf("def no_vnc_url():"), viewer.indexOf("class Handler")), /params\[\"password\"\]/);
});
