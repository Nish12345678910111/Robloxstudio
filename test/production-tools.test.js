import test from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { PRODUCTION_SUITES, PRODUCTION_ROUTE_PATHS, getProductionSeo } from "../cloudflare-pages/src/shared/productionsRegistry.ts";
import { getProductionsDirectorySeo } from "../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { getProductionsMoreSeo } from "../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { makeProductionToolSampleFile, PRODUCTION_TOOL_SAMPLES } from "../cloudflare-pages/src/shared/production-tool-samples.js";
import { PRODUCTION_PROCESSOR_KINDS, runProductionProcessor } from "../cloudflare-pages/src/shared/production-tool-processors.js";

const IMAGE_FILE_KINDS = new Set(["clothing-template", "safe-zone", "icon-crop"]);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

function readSshString(bytes, state) {
  assert.ok(state.offset + 4 <= bytes.length, "SSH string has a four-byte length");
  const length = bytes.readUInt32BE(state.offset);
  state.offset += 4;
  assert.ok(length <= bytes.length - state.offset, "SSH string stays within the key container");
  const value = bytes.subarray(state.offset, state.offset + length);
  state.offset += length;
  return value;
}

function validateOpenSshKey(armored, expectedType) {
  assert.match(armored, /^-----BEGIN OPENSSH PRIVATE KEY-----\n[\s\S]+\n-----END OPENSSH PRIVATE KEY-----\n$/);
  const encoded = armored.split("\n").slice(1, -2).join("");
  const bytes = Buffer.from(encoded, "base64");
  assert.equal(bytes.subarray(0, 15).toString("binary"), "openssh-key-v1\0");
  const state = { offset: 15 };
  assert.equal(readSshString(bytes, state).toString(), "none");
  assert.equal(readSshString(bytes, state).toString(), "none");
  assert.equal(readSshString(bytes, state).length, 0);
  assert.equal(bytes.readUInt32BE(state.offset), 1);
  state.offset += 4;
  const publicKey = readSshString(bytes, state);
  const privateBlock = readSshString(bytes, state);
  assert.equal(state.offset, bytes.length);

  const privateState = { offset: 8 };
  const keyType = readSshString(privateBlock, privateState).toString();
  assert.equal(keyType, expectedType);
  assert.equal(readSshString(publicKey, { offset: 0 }).toString(), expectedType);
  assert.equal(bytes.readUInt32BE(15), 4, "none cipher string length");
  const checkOne = privateBlock.readUInt32BE(0);
  assert.equal(privateBlock.readUInt32BE(4), checkOne, "OpenSSH check integers match");
  const expectedStrings = expectedType === "ssh-ed25519" ? 3 : 7;
  for (let index = 0; index < expectedStrings; index++) readSshString(privateBlock, privateState);
  const padding = privateBlock.subarray(privateState.offset);
  assert.ok(padding.length <= 8);
  assert.deepEqual([...padding], Array.from({ length: padding.length }, (_, index) => index + 1));
}

test("production registry preserves legacy routes and declares 26 Nish1 suites with 79 tools", () => {
  const tools = PRODUCTION_SUITES.flatMap(suite => suite.tools);
  const legacy = tools.filter(tool => !tool.experience && tool.kind !== "browser-game");
  const custom = tools.filter(tool => tool.experience);
  const arcadeGames = tools.filter(tool => tool.kind === "browser-game");
  assert.equal(PRODUCTION_SUITES.length, 33);
  assert.equal(legacy.length, 74);
  assert.equal(custom.length, 72);
  assert.equal(arcadeGames.length, 7);
  assert.equal(tools.length, 153);
  assert.equal(PRODUCTION_SUITES.find(suite => suite.slug === "nish1/nishonlinegames")?.tools.length, 7);
  assert.equal(new Set(tools.map(tool => `${PRODUCTION_SUITES.find(suite => suite.tools.includes(tool)).slug}/${tool.slug}`)).size, tools.length);
  assert.equal(PRODUCTION_ROUTE_PATHS.length, 186);
  assert.equal(new Set(PRODUCTION_ROUTE_PATHS).size, PRODUCTION_ROUTE_PATHS.length);
  assert.ok(tools.every(tool => tool.clientOnly === true));
  assert.ok(tools.every(tool => getProductionSeo(PRODUCTION_SUITES.find(suite => suite.tools.includes(tool)).slug, tool.slug)?.canonical.startsWith("https://nishproductions.pages.dev/")));
  assert.deepEqual(new Set(PRODUCTION_PROCESSOR_KINDS), new Set(legacy.map(tool => tool.kind)));
  assert.deepEqual(new Set(Object.keys(PRODUCTION_TOOL_SAMPLES)), new Set(legacy.map(tool => tool.kind)));
  assert.deepEqual(PRODUCTION_ROUTE_PATHS.filter(path => !path.startsWith("/nish1/")), [
    ...PRODUCTION_SUITES.filter(suite => !suite.slug.startsWith("nish1/")).flatMap(suite => [`/${suite.slug}`, ...suite.tools.map(tool => `/${suite.slug}/${tool.slug}`)]),
  ]);
});

test("production workspaces expose two clear steps, safe samples, guide replay, and action feedback", () => {
  const workspace = read("../cloudflare-pages/src/shared/ProductionToolWorkspace.jsx");
  const guide = read("../cloudflare-pages/src/shared/GuidedTour.jsx");
  assert.match(workspace, /<span>STEP 1<\/span><h2>Enter your input<\/h2>/);
  assert.match(workspace, /<span>STEP 2<\/span><h2>Live result &amp; copy \/ download<\/h2>/);
  assert.match(workspace, /Safe sample values loaded/);
  assert.ok(workspace.includes("}>Copy</button>"));
  assert.ok(workspace.includes("}>Download</button>"));
  assert.match(workspace, /downloaded locally/);
  assert.match(workspace, /nish:replay-guided-tour/);
  assert.match(guide, /guided-tour-pointer/);
  assert.match(guide, /Previous/);
  assert.match(guide, /Next/);
  assert.match(guide, /Skip/);
});

test("walkthrough wording matches each page instead of calling every page a tool", () => {
  const guide = read("../cloudflare-pages/src/shared/GuidedTour.jsx");
  const suitePage = read("../cloudflare-pages/src/shared/ProductionSuitePage.jsx");
  const workspace = read("../cloudflare-pages/src/shared/ProductionToolWorkspace.jsx");
  const discordPage = read("../cloudflare-pages/src/shared/NishDiscordToolsPage.jsx");
  const devtoolsPage = read("../cloudflare-pages/src/shared/NishDevToolsPage.jsx");
  const webhookStudio = read("../cloudflare-pages/src/shared/DiscordWebhookStudio.jsx");
  assert.ok(guide.includes('subject = "this page", label = "Page tour"'));
  assert.ok(guide.includes("Take a short, interactive tour of {safeSubject}."));
  assert.ok(guide.includes("aria-label={`Show ${safeLabel.toLowerCase()}`}"));
  assert.ok(!guide.includes("tour of this tool"));
  assert.ok(suitePage.includes('subject="this production suite" label="Suite tour"'));
  assert.ok(workspace.includes('subject="this browser tool" label="Tool guide"'));
  assert.ok(discordPage.includes('subject={tool ? "this Discord utility" : "the Discord directory"} label={tool ? "Utility guide" : "Directory guide"}'));
  assert.ok(devtoolsPage.includes('subject={tool ? "this browser utility" : "the DevTools library"} label={tool ? "Utility guide" : "Library guide"}'));
  assert.ok(webhookStudio.includes('subject="this webhook studio" label="Studio guide"'));
});

test("safe sample values produce a non-empty browser processor result for all non-image tools", async () => {
  const tools = PRODUCTION_SUITES.flatMap(suite => suite.tools).filter(tool => !tool.experience && tool.kind !== "browser-game");
  const failures = [];
  for (const tool of tools) {
    if (IMAGE_FILE_KINDS.has(tool.kind)) continue;
    const values = { ...PRODUCTION_TOOL_SAMPLES[tool.kind] };
    if (tool.kind === "bpm") values.taps = [1_000, 1_500, 2_000];
    try {
      const result = await runProductionProcessor(tool.kind, values, makeProductionToolSampleFile(tool.kind));
      assert.equal(typeof result.text, "string");
      assert.ok(result.text.length > 0, "sample output should be present");
      assert.ok(result.filename, "sample output has a download name");
    } catch (error) { failures.push(`${tool.kind}: ${error.message}`); }
  }
  assert.deepEqual(failures, []);
});

test("browser SSH generator exports valid Ed25519 and RSA OpenSSH containers and matching signing keys", async () => {
  const payload = new TextEncoder().encode("nish-browser-ssh-key-test");
  for (const algorithm of ["ed25519", "rsa-3072"]) {
    const result = await runProductionProcessor("ssh-key", { algorithm });
    const data = JSON.parse(result.text);
    const expectedType = algorithm === "ed25519" ? "ssh-ed25519" : "ssh-rsa";
    assert.equal(data.algorithm, algorithm);
    assert.match(data.publicKeyOpenSSH, new RegExp(`^${expectedType} [A-Za-z0-9+/]+=* nish-browser-generated$`));
    validateOpenSshKey(data.privateKeyOpenSSH, expectedType);
    const privateKey = createPrivateKey(data.privateKeyPkcs8PEM);
    const publicKey = createPublicKey(data.publicKeySpkiPEM);
    const signature = algorithm === "ed25519" ? sign(null, payload, privateKey) : sign("RSA-SHA256", payload, privateKey);
    assert.equal(verify(algorithm === "ed25519" ? null : "RSA-SHA256", payload, publicKey, signature), true);
    assert.ok(data.note.includes("Generated locally"));
  }
});

test("OpenPGP processor encrypts and decrypts locally with a passphrase", async () => {
  const passphrase = "local sample passphrase";
  const message = "A browser-only sample message.";
  const encrypted = await runProductionProcessor("encrypt", { mode: "encrypt", passphrase, message });
  assert.match(encrypted.text, /^-----BEGIN PGP MESSAGE-----/);
  const decrypted = await runProductionProcessor("encrypt", { mode: "decrypt", passphrase, ciphertext: encrypted.text });
  assert.equal(decrypted.text, message);
  await assert.rejects(() => runProductionProcessor("encrypt", { mode: "decrypt", passphrase: "wrong passphrase", ciphertext: encrypted.text }));
});
