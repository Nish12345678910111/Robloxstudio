import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequestGet as privateChatGet, onRequestPost as privateChatPost } from "../functions/api/users/[numericId]/chat.js";
import { GET as vercelGet } from "../app/api/[[...path]]/route.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Nish Chat uses the authenticated Cloud Phone private-message API", async () => {
  const response = await privateChatGet({
    request: new Request("https://nishproductions.pages.dev/api/users/1000001/chat"),
    env: {}, params: { numericId: "1000001" },
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "unauthorized");
});

test("Nish Chat keeps same-origin protection for message sends", async () => {
  const response = await privateChatPost({
    request: new Request("https://nishproductions.pages.dev/api/users/1000001/chat", {
      method: "POST",
      headers: { origin: "https://untrusted.example", "content-type": "application/json" },
      body: JSON.stringify({ content: "Nope" }),
    }),
    env: {}, params: { numericId: "1000001" },
  });
  assert.equal(response.status, 403);
});

test("Vercel routes private chat through Cloud Phone auth and no longer exposes the separate Realtime Chat API", async () => {
  const legacy = await vercelGet(
    new Request("https://nishcloudphone.vercel.app/api/users/1000001/chat"),
    { params: Promise.resolve({ path: ["users", "1000001", "chat"] }) },
  );
  assert.equal(legacy.status, 401);

  const removed = await vercelGet(
    new Request("https://nishcloudphone.vercel.app/api/realtime-chat"),
    { params: Promise.resolve({ path: ["realtime-chat"] }) },
  );
  assert.equal(removed.status, 401, "direct Vercel requests are rejected before route-existence lookup without the trusted Pages relay marker");
});

test("/chat renders the same Nish Chat component as Cloud Phone Users, with the shared account session", () => {
  const cloudflareRoutes = read("../cloudflare-pages/src/main.jsx");
  const dashboard = read("../cloudflare-pages/src/shared/Dashboard.jsx");
  const page = read("../cloudflare-pages/src/shared/UsersChatPage.jsx");
  const usersChat = read("../cloudflare-pages/src/shared/UsersChat.jsx");
  const chatPage = read("../app/chat/page.js");
  const profilePage = read("../app/chat/users/[numericId]/page.js");
  const loginPage = read("../app/chat/login/page.js");
  const signupPage = read("../app/chat/signup/page.js");
  const cloudPhoneLogin = read("../app/cloudphone/login/page.js");
  const cloudPhoneSignup = read("../app/cloudphone/signup/page.js");
  const loginComponent = read("../cloudflare-pages/src/shared/Login.jsx");
  const legacyApi = read("../functions/api/chat.js");
  const friendsApi = read("../functions/api/friends.js");
  const requestsApi = read("../functions/api/message-requests.js");

  assert.ok(cloudflareRoutes.includes('if (path === "/chat") return <UsersChatPage />;'));
  assert.ok(cloudflareRoutes.includes("return <UsersChatPage initialUserId={chatProfile[1]} />;"));
  assert.doesNotMatch(cloudflareRoutes, /RealtimeChat/);
  assert.match(dashboard, /<UsersChat user=\{user\} initialUserId=\{initialUserId\}/);
  assert.match(page, /fetch\("\/api\/me"/);
  assert.match(page, /accountStatus === "guest"[\s\S]*\/home\/account\/login\?next=%2Fchat/);
  assert.match(page, /No member names, conversations, or account details are loaded in this preview/);
  assert.match(page, /const handleSessionExpired = useCallback/);
  assert.ok(page.indexOf("const handleSessionExpired = useCallback") < page.indexOf("if (loading) return"), "all hooks must be declared before account-state early returns");
  assert.match(page, /<UsersChat user=\{account\} initialUserId=\{initialUserId\} routeBase="\/chat" onToast=\{pushToast\} onSessionExpired=\{handleSessionExpired\}/);
  assert.doesNotMatch(page, /\/api\/(?:phones|keys)/);
  assert.match(chatPage, /UsersChatPage/);
  assert.match(profilePage, /UsersChatPage initialUserId=\{numericId\}/);
  assert.match(loginPage, /productTitle="Nish Chat"/);
  assert.match(signupPage, /productTitle="Nish Chat"/);
  assert.match(loginPage, /safeNextPath/);
  assert.match(signupPage, /safeNextPath/);
  for (const authPage of [cloudPhoneLogin, cloudPhoneSignup]) {
    assert.match(authPage, /function safeNextPath/);
    assert.match(authPage, /redirect\(next\)/);
    assert.match(authPage, /next=\{next\}/);
    assert.match(authPage, /authBase="\/cloudphone"/);
  }
  assert.match(loginComponent, /const nextQuery = next && next !== "\/home" \? `\?next=/);
  assert.match(loginComponent, /location\.replace\(next \|\| "\/home"\)/);
  assert.match(usersChat, /Message requests/);
  assert.match(usersChat, /Incoming friend requests/);
  assert.match(usersChat, /async function friendAction/);
  assert.match(usersChat, /async function respondMessageRequest/);
  assert.match(usersChat, /if\(response\.status===401\)\{handleSessionExpired\(\);return;\}/, "expired sessions hide cached private messages before actions complete");
  assert.match(usersChat, /if\(keyResponse\.status===401\)\{handleSessionExpired\(\);return;\}/);
  assert.match(usersChat, /if\(response\.status===401\)handleSessionExpired\(\);/);
  assert.match(usersChat, /routeBase === "\/chat"/);
  assert.match(usersChat, /\/api\/users\//);
  assert.match(usersChat, /!isPersonList\(userData\.users\)/);
  assert.match(usersChat, /!data\.messages\.every\(message => isRecord\(message\) && typeof message\.id === "string" && typeof message\.content === "string"\)/);
  assert.match(legacyApi, /messageRequestStatus/);
  assert.match(friendsApi, /createFriendRequest/);
  assert.match(friendsApi, /respondFriendRequest/);
  assert.match(requestsApi, /listMessageRequests/);
  assert.match(requestsApi, /respondMessageRequest/);
});
