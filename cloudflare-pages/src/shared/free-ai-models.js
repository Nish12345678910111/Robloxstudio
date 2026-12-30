// Public, provider-neutral model aliases. The server maps each ID to a
// server-managed free model target; never add provider names or credentials here.
// Keep this list in sync with FREE_AI_PUBLIC_MODEL_TARGETS in ai-chat.js.
export const FREE_AI_MODEL_CATALOG = Object.freeze([
  Object.freeze({
    id: "auto:free",
    label: "Automatic free route",
    description: "Chooses from the available free-model pool and can analyze images when a compatible model is available.",
    random: true,
    vision: true,
  }),
  Object.freeze({
    id: "gpt-oss-20b",
    label: "GPT-OSS 20B",
    description: "A compact general-purpose model for quick answers and everyday tasks.",
    random: true,
    vision: false,
  }),
  Object.freeze({
    id: "gpt-oss-120b",
    label: "GPT-OSS 120B",
    description: "A larger general-purpose model for more complex tasks.",
    random: true,
    vision: false,
  }),
  Object.freeze({
    id: "vision-27b",
    label: "Vision 27B",
    description: "A vision-capable model for image understanding and visual questions.",
    random: true,
    vision: true,
  }),
  Object.freeze({
    id: "flash-lite",
    label: "Flash-Lite 3.1",
    description: "A fast, lightweight model that supports image input and concise answers.",
    random: true,
    vision: true,
  }),
  Object.freeze({
    id: "community-free",
    label: "Community Free Pool",
    description: "A rotating pool of free community models with built-in route fallbacks; capacity and availability can change.",
    random: true,
    vision: false,
  }),
  Object.freeze({
    id: "gateway-free",
    label: "Shared Free Gateway",
    description: "A dynamic free route for general-purpose chat; current capacity and capabilities depend on the upstream route.",
    random: true,
    vision: false,
  }),
  Object.freeze({
    id: "volunteer-chat",
    label: "Volunteer Worker Pool",
    description: "Free community inference with anonymous access and no account or key. Anonymous requests have lower queue priority, and online workers can change.",
    random: true,
    vision: false,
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
    description: "What the app retains, abuse limits, external processing, and capacity caveats.",
  }),
]);
