import test from "node:test";
import assert from "node:assert/strict";
import { configuredProviderApiKeys } from "../functions/_lib/ai-provider-credentials.js";

test("provider credentials include the base key then positive numbered slots in numeric order", () => {
  const credentials = configuredProviderApiKeys({
    OPENROUTER_API_KEY_10: "ten-key",
    OPENROUTER_API_KEY_2: " two-key ",
    OPENROUTER_API_KEY: " base-key ",
    OPENROUTER_API_KEY_1: "base-key",
    OPENROUTER_API_KEY_3: "  ",
    OPENROUTER_API_KEY_0: "zero-key",
    OPENROUTER_API_KEY_01: "padded-key",
    OPENROUTER_API_KEY_2_BACKUP: "invalid-suffix-key",
    OPENROUTER_API_KEY_999999999999999999999999999999999999: "large-index-key",
    OTHER_PROVIDER_API_KEY_1: "other-provider-key",
  }, "OPENROUTER_API_KEY");

  assert.deepEqual(credentials, [
    { envKey: "OPENROUTER_API_KEY", apiKey: "base-key" },
    { envKey: "OPENROUTER_API_KEY_2", apiKey: "two-key" },
    { envKey: "OPENROUTER_API_KEY_10", apiKey: "ten-key" },
    { envKey: "OPENROUTER_API_KEY_999999999999999999999999999999999999", apiKey: "large-index-key" },
  ]);
});

test("numbered provider credentials work without a base key and have no fixed slot limit", () => {
  const env = Object.fromEntries(Array.from({ length: 64 }, (_unused, index) => [
    `GROQ_API_KEY_${index + 1}`,
    `groq-key-${index + 1}`,
  ]));
  const credentials = configuredProviderApiKeys(env, "GROQ_API_KEY");

  assert.equal(credentials.length, 64);
  assert.deepEqual(credentials.slice(0, 2), [
    { envKey: "GROQ_API_KEY_1", apiKey: "groq-key-1" },
    { envKey: "GROQ_API_KEY_2", apiKey: "groq-key-2" },
  ]);
  assert.deepEqual(credentials.at(-1), { envKey: "GROQ_API_KEY_64", apiKey: "groq-key-64" });
});

test("provider credential discovery rejects invalid arguments and ignores empty slots", () => {
  assert.deepEqual(configuredProviderApiKeys(null, "GROQ_API_KEY"), []);
  assert.deepEqual(configuredProviderApiKeys({ GROQ_API_KEY_1: "key" }, ""), []);
  assert.deepEqual(configuredProviderApiKeys({ GROQ_API_KEY: " ", GROQ_API_KEY_1: "", GROQ_API_KEY_2: null }, "GROQ_API_KEY"), []);
});
