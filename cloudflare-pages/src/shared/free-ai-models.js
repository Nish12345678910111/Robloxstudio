// Provider-neutral public IDs accepted by the password-free Free AI API.
// The server maps these aliases to its isolated, server-managed provider pool.
// The random pool stays on compact chat models and dynamic free routing.
export const FREE_AI_MODEL_CATALOG = Object.freeze([
  Object.freeze({
    id: "auto:free",
    label: "Automatic free route",
    description: "A provider-managed free route. Its upstream model can change with availability.",
    random: true,
  }),
  Object.freeze({
    id: "gpt-oss-20b",
    label: "GPT-OSS 20B",
    description: "A compact general-purpose choice for quick answers and everyday tasks; included in random:free.",
    random: true,
  }),
  Object.freeze({
    id: "flash-lite",
    label: "Flash-Lite 3.1",
    description: "A fast, lightweight model for concise answers. Access and free-tier limits depend on the configured account.",
    random: true,
  }),
]);

export const FREE_AI_MODEL_IDS = Object.freeze(FREE_AI_MODEL_CATALOG.map(model => model.id));
export const FREE_AI_RANDOM_MODEL_IDS = Object.freeze(FREE_AI_MODEL_CATALOG.filter(model => model.random).map(model => model.id));
export const FREE_AI_RANDOM_MODEL = "random:free";
export const FREE_AI_MAX_MODEL_CHOICES = 4;

/** Keep a named choice explicit; only random:free opts into the automatic pool. */
export function getFreeAIPlaygroundModelSelection(modelId) {
  if (modelId === FREE_AI_RANDOM_MODEL) return { model: FREE_AI_RANDOM_MODEL };
  if (typeof modelId !== "string" || !FREE_AI_MODEL_IDS.includes(modelId)) {
    throw new Error("Choose a listed model ID or random:free.");
  }
  return { model: modelId };
}

export const FREE_AI_PAGE_PATH = "/nishaichat/free_ai/web";
export const FREE_AI_API_PATH = `${FREE_AI_PAGE_PATH}/api`;
export const FREE_AI_DOCUMENTS_PATH = `${FREE_AI_PAGE_PATH}/documents`;
export const FREE_AI_MODEL_DOCUMENT_PATH = `${FREE_AI_DOCUMENTS_PATH}/models`;

export const FREE_AI_DOCUMENTS = Object.freeze([
  Object.freeze({
    title: "API guide",
    href: `${FREE_AI_PAGE_PATH}#api`,
    description: "Endpoint, JSON request shape, streaming events, request limits, and stateless behavior.",
  }),
  Object.freeze({
    title: "Available model IDs",
    href: FREE_AI_MODEL_DOCUMENT_PATH,
    description: "Public aliases, short descriptions, and which IDs are included in random:free.",
  }),
  Object.freeze({
    title: "Privacy and availability",
    href: `${FREE_AI_PAGE_PATH}#privacy`,
    description: "What the app retains, abuse limits, upstream processing, and capacity caveats.",
  }),
]);
