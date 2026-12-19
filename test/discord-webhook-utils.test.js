import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDiscordWebhookEndpoint,
  formatDiscordWebhookCurl,
  makeDiscordMessagePayload,
  normalizeDiscordWebhookUrl,
  validateDiscordMessagePayload,
} from "../cloudflare-pages/src/shared/discord-webhook-utils.js";

const webhookId = "123456789012345678";
const webhookToken = "Abcdefghijklmnop_1234567890";
const webhookUrl = `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`;
const messageId = "223456789012345678";
const threadId = "323456789012345678";

test("webhook URLs accept only HTTPS Discord webhook endpoints without extra credentials or query data", () => {
  assert.equal(normalizeDiscordWebhookUrl(`${webhookUrl}/`), webhookUrl);
  assert.equal(normalizeDiscordWebhookUrl(webhookUrl.replace("discord.com", "discordapp.com")), webhookUrl.replace("discord.com", "discordapp.com"));

  for (const value of [
    webhookUrl.replace("https://", "http://"),
    webhookUrl.replace("discord.com", "discord.com.evil.example"),
    webhookUrl.replace("/api/webhooks/", "/api/users/"),
    `${webhookUrl}?wait=true`,
    `${webhookUrl}#fragment`,
    webhookUrl.replace("https://", "https://user@"),
    webhookUrl.replace("discord.com", "discord.com:8443"),
    `https://discord.com/api/webhooks/1234/${webhookToken}`,
    `https://discord.com/api/webhooks/${webhookId}/short`,
    `${webhookUrl}/messages/${messageId}`,
  ]) assert.throws(() => normalizeDiscordWebhookUrl(value));
});

test("webhook operations add validated message and thread parameters", () => {
  const endpoint = new URL(buildDiscordWebhookEndpoint(webhookUrl, {
    operation: "send-message", threadId, threadName: "  Release & notes  ", wait: true,
  }));
  assert.equal(endpoint.pathname, `/api/webhooks/${webhookId}/${webhookToken}`);
  assert.equal(endpoint.searchParams.get("thread_id"), threadId);
  assert.equal(endpoint.searchParams.get("thread_name"), "Release & notes");
  assert.equal(endpoint.searchParams.get("wait"), "true");

  const edit = new URL(buildDiscordWebhookEndpoint(webhookUrl, { operation: "edit-message", messageId, threadId }));
  assert.equal(edit.pathname, `/api/webhooks/${webhookId}/${webhookToken}/messages/${messageId}`);
  assert.equal(edit.searchParams.get("thread_id"), threadId);
  assert.throws(() => buildDiscordWebhookEndpoint(webhookUrl, { operation: "delete-message" }), /message ID/);
  assert.throws(() => buildDiscordWebhookEndpoint(webhookUrl, { operation: "send-message", threadId: "not-an-id" }), /Thread IDs/);
  assert.throws(() => buildDiscordWebhookEndpoint(webhookUrl, { operation: "arbitrary-request" }), /valid webhook operation/);
});

test("message payloads default to no allowed mentions and enforce Discord embed limits", () => {
  const payload = makeDiscordMessagePayload({
    content: "Build update",
    username: "Dev Bot",
    tts: true,
    allowed_mentions: { parse: ["everyone", "unsupported"], users: [messageId], roles: [threadId] },
    embeds: [{ title: "Release", description: "Changes are ready.", color: "#5865f2", fields: [{ name: "Status", value: "Live", inline: true }] }],
  }, [{ name: "release-notes.txt" }]);
  assert.deepEqual(payload.allowed_mentions, { parse: ["everyone"], users: [messageId], roles: [threadId], replied_user: false });
  assert.equal(payload.embeds[0].color, 0x5865f2);
  assert.deepEqual(payload.attachments, [{ id: 0, filename: "release-notes.txt" }]);
  assert.equal(validateDiscordMessagePayload(payload, [{ name: "release-notes.txt" }]), "");

  const safeDefault = makeDiscordMessagePayload({ content: "Hello @everyone" });
  assert.deepEqual(safeDefault.allowed_mentions, { parse: [], users: [], roles: [], replied_user: false });
  assert.match(validateDiscordMessagePayload({ content: "", embeds: [] }), /Add message text/);
  assert.match(validateDiscordMessagePayload({ content: "hello", embeds: Array.from({ length: 11 }, () => ({ title: "x" })) }), /up to 10 embeds/);
  assert.match(validateDiscordMessagePayload({ content: "hello", embeds: [{ title: "x", fields: [{ name: "", value: "missing" }] }] }), /needs both a name and a value/);
  assert.throws(() => validateDiscordMessagePayload({ content: "hello", allowed_mentions: { users: ["123"] } }), /Allowed user IDs/);
});

test("cURL exports shell-quote webhook tokens and support multipart attachment placeholders", () => {
  const jsonCurl = formatDiscordWebhookCurl({ method: "post", endpoint: webhookUrl, payload: { content: "it's ready" } });
  assert.match(jsonCurl, /^curl --request POST /);
  assert.ok(jsonCurl.includes(webhookToken));
  assert.ok(jsonCurl.includes("--header 'Content-Type: application/json'"));
  assert.ok(jsonCurl.includes("--data '"));
  assert.ok(jsonCurl.includes("'\\''"), "single quotes in JSON are shell-escaped");

  const multipart = formatDiscordWebhookCurl({
    method: "POST", endpoint: webhookUrl, payload: { content: "file" }, files: [{ name: "report.txt" }],
  });
  assert.ok(multipart.includes("payload_json="));
  assert.ok(multipart.includes("files[0]=@/PATH/TO/report.txt"));
  assert.ok(!multipart.includes("Content-Type: application/json"));
});
