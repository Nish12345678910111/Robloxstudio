import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NISH_DISCORD_TOOLS,
  NISH_DISCORD_TOOL_BY_SLUG,
  NISH_DISCORD_TOOLS_ROOT,
  getNishDiscordToolPath,
  getNishDiscordToolSeo,
  resolveNishDiscordToolSlug,
} from "../cloudflare-pages/src/shared/nish-discord-tools-seo.js";
import {
  sanitizeNishDiscordPresetForm,
  sanitizeNishDiscordPresets,
} from "../cloudflare-pages/src/shared/nish-discord-tools-storage.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Discord tools expose unique canonical routes and resolve the documented slug aliases", () => {
  assert.equal(NISH_DISCORD_TOOLS.length, 39);
  assert.equal(new Set(NISH_DISCORD_TOOLS.map(tool => tool.slug)).size, NISH_DISCORD_TOOLS.length);
  assert.equal(resolveNishDiscordToolSlug("//DISCORD-POLL-BUILDER//"), "poll-builder");
  assert.equal(resolveNishDiscordToolSlug("native-poll-builder"), "poll-builder");
  assert.equal(resolveNishDiscordToolSlug("open-graph-debugger"), "og-preview-debugger");
  assert.equal(resolveNishDiscordToolSlug("discord-timestamp-maker"), "timestamp-generator");
  assert.equal(resolveNishDiscordToolSlug("unknown-tool"), "unknown-tool");
  assert.equal(getNishDiscordToolPath("discord-poll-builder"), `${NISH_DISCORD_TOOLS_ROOT}/poll-builder`);
  assert.equal(getNishDiscordToolPath("discord-webhook-sender"), `${NISH_DISCORD_TOOLS_ROOT}/webhook`);
  assert.equal(getNishDiscordToolPath("unknown-tool"), null);
});

test("Discord tool SEO uses canonical aliases, concise descriptions, FAQ markup, and the webhook studio URL", () => {
  for (const tool of NISH_DISCORD_TOOLS) {
    const metadata = getNishDiscordToolSeo(tool.slug);
    assert.ok(metadata.title.length <= 70, `${tool.slug} title is concise`);
    assert.ok(metadata.description.length <= 160, `${tool.slug} description is concise`);
    assert.equal(metadata.canonical, `https://nishproductions.pages.dev${getNishDiscordToolPath(tool.slug)}`);
    assert.ok(metadata.keywords.some(keyword => keyword.toLowerCase().includes("discord")));
    if (tool.slug !== "webhook-sender") {
      assert.equal(metadata.jsonLd["@graph"][0]["@type"], "SoftwareApplication");
      assert.equal(metadata.jsonLd["@graph"].at(-1)["@type"], "FAQPage");
    }
  }
  assert.equal(getNishDiscordToolSeo("discord-poll-builder").canonical, "https://nishproductions.pages.dev/nishdiscordtools/poll-builder");
  assert.equal(getNishDiscordToolSeo("discord-webhook-sender").canonical, "https://nishproductions.pages.dev/nishdiscordtools/webhook");
  assert.equal(getNishDiscordToolSeo("discord-webhook-sender").canonical, getNishDiscordToolSeo("webhook-sender").canonical);
  assert.equal(NISH_DISCORD_TOOL_BY_SLUG.get("webhook-sender").slug, "webhook-sender");
});

test("direct Discord and Open Graph requests disclose their destination and transmitted data", () => {
  const page = read("../cloudflare-pages/src/shared/NishDiscordToolsPage.jsx");
  const advanced = read("../cloudflare-pages/src/shared/NishDiscordAdvancedTool.jsx");
  const pollFaq = getNishDiscordToolSeo("poll-builder").jsonLd["@graph"].at(-1).mainEntity.map(item => item.acceptedAnswer.text).join(" ");
  const ogFaq = getNishDiscordToolSeo("og-preview-debugger").jsonLd["@graph"].at(-1).mainEntity.map(item => item.acceptedAnswer.text).join(" ");

  assert.match(pollFaq, /webhook URL and generated poll payload directly to Discord/);
  assert.match(ogFaq, /URL path and query/);
  assert.match(ogFaq, /network address/);
  assert.match(page, /Optional direct request/);
  assert.match(page, /Discord receives this URL and the poll payload/);
  assert.match(page, /site can see your IP and standard request metadata/);
  assert.match(advanced, /DIRECT_DISCORD_REQUEST_DISCLOSURES/);
  assert.match(advanced, /DIRECT TO DISCORD/);
  assert.match(advanced, /component memory; no Nish relay/);
  assert.doesNotMatch(page, /100% client-side/);
  assert.doesNotMatch(advanced, /NO SERVER/);
});

test("poll presets strip webhook URLs on save and clean secrets from older local presets", () => {
  const legacy = [
    { id: "poll-1", slug: "discord-poll-builder", name: "Poll", webhookUrl: "top-level-secret", form: { question: "Lunch?", webhookUrl: "https://discord.com/api/webhooks/private-secret", duration: 24 } },
    { id: "other-1", slug: "timestamp-generator", name: "Time", form: { timestamp: "2026-01-01T00:00", webhookUrl: "kept-for-non-poll-tool" } },
    null,
  ];
  const sanitized = sanitizeNishDiscordPresets(legacy);
  assert.equal(sanitized.length, 2);
  assert.equal("webhookUrl" in sanitized[0].form, false);
  assert.equal("webhookUrl" in sanitized[0], false);
  assert.equal(sanitized[0].form.question, "Lunch?");
  assert.equal(sanitized[1].form.webhookUrl, "kept-for-non-poll-tool");
  assert.deepEqual(sanitizeNishDiscordPresetForm("poll-builder", { question: "Q", webhookUrl: "secret" }), { question: "Q" });
  assert.deepEqual(sanitizeNishDiscordPresets("not-an-array"), []);
});

test("Discord aliases, separate-catalog discovery, sitemap generation, and static SEO output are wired", () => {
  const routes = read("../cloudflare-pages/src/main.jsx");
  const page = read("../cloudflare-pages/src/shared/NishDiscordToolsPage.jsx");
  const toolUtils = read("../cloudflare-pages/src/shared/nish-discord-tools-utils.js");
  const home = read("../cloudflare-pages/src/shared/PublicHome.jsx");
  const homeSeo = read("../cloudflare-pages/src/shared/public-home-seo.js");
  const sitemap = read("../cloudflare-pages/src/shared/nish-devtools-sitemap.js");
  const vite = read("../cloudflare-pages/vite.config.mjs");
  const redirects = read("../cloudflare-pages/public/_redirects");

  assert.match(routes, /resolveNishDiscordToolSlug\(discordSlug\)/);
  assert.match(routes, /getNishDiscordToolPath\(resolvedSlug\)/);
  assert.match(routes, /canonicalPath\}\$\{window\.location\.search\}/);
  assert.match(page, /resolveNishDiscordToolSlug\(requestedSlug\)/);
  assert.match(page, /getNishDiscordToolPath\(item\.slug\)/);
  assert.match(page, /sanitizeNishDiscordPresets\(safeRead\(PRESETS_KEY, \[\]\)\)/);
  assert.match(page, /sanitizeNishDiscordPresetForm\(tool\.slug, currentForm\)/);
  assert.match(page, /safePageUrl\(form\.pageUrl\)/);
  assert.match(page, /import \{ metadataTags, readOgMetadata, safePageUrl \} from "\.\/nish-discord-tools-utils\.js"/);
  assert.match(toolUtils, /safePreviewUrl\(meta\("og:image", "twitter:image"\), pageUrl\)/);
  assert.doesNotMatch(toolUtils, /DOMParser|parseFromString/);
  assert.match(page, /fetch\(url\.href, \{ method: "GET", mode: "cors", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer"/);
  assert.match(page, /The webhook URL is never stored/);
  assert.match(page, /<input type="search" aria-label="Search Discord tools"/);
  assert.doesNotMatch(home, /name: "Nish Discord Tools"/);
  assert.doesNotMatch(home, /href: cloudflareHref\("\/nishdiscordtools\/", deployment\)/);
  assert.doesNotMatch(home, /Discord Tools/);
  assert.ok(homeSeo.includes("Nish Cloud Phone"));
  assert.ok(homeSeo.includes("Nish AI Chat"));
  assert.doesNotMatch(homeSeo, /NISH_DISCORD_TOOLS|Nish Discord Tools/);
  assert.ok(sitemap.includes("NISH_DISCORD_TOOLS"));
  assert.ok(sitemap.includes("getNishDiscordToolPath"));
  assert.ok(vite.includes("renderDiscordHubFallback"));
  assert.ok(vite.includes("renderDiscordToolFallback"));
  assert.ok(vite.includes("Inputs are processed in this browser by default; no Nish server or backend proxy is used."));
  assert.ok(vite.includes("NISH_DISCORD_TOOLS"));
  assert.match(redirects, /^\/discord-webhook-sender \/nishdiscordtools\/webhook 301$/m);
  assert.match(redirects, /^\/nishdiscordtools\/discord-webhook-sender \/nishdiscordtools\/webhook 301$/m);
  assert.match(redirects, /^\/nishdiscordtools\/webhook-sender\/ \/nishdiscordtools\/webhook 301$/m);
});

test("Webhook Studio discloses its explicit local-secret preset behavior and sends direct to Discord", () => {
  const studio = read("../cloudflare-pages/src/shared/DiscordWebhookStudio.jsx");
  assert.match(studio, /function saveCurrentPreset\(\)[\s\S]*webhookUrl: normalized/);
  assert.match(studio, /onClick=\{saveCurrentPreset\}>Save URL \+ draft/);
  assert.match(studio, /A webhook URL is a secret/);
  assert.match(studio, /safePageUrl\(value\)/);
  assert.match(studio, /Presets, including the webhook URL, are saved only in this browser’s localStorage\. Do not use shared or public devices\./);
  assert.match(studio, /fetch\(plan\.endpoint, \{[\s\S]*mode: "cors",[\s\S]*credentials: "omit"/);
  assert.doesNotMatch(studio, /fetch\(["']\/api\//);
});
