// Provider-neutral public IDs accepted by the password-free Free AI API.
// The server maps these aliases to its isolated, server-managed provider pool.
export const FREE_AI_MODEL_CATALOG = Object.freeze([
  Object.freeze({
    id: "auto:free",
    label: "Automatic free route",
    description: "A provider-managed route; availability and upstream model routing can change.",
    random: true,
  }),
  Object.freeze({
    id: "gpt-oss-20b",
    label: "GPT-OSS 20B",
    description: "A balanced general-purpose model for quick questions and everyday tasks.",
    random: true,
  }),
  Object.freeze({
    id: "gpt-oss-120b",
    label: "GPT-OSS 120B",
    description: "A higher-capacity option for more involved reasoning and writing tasks.",
    random: true,
  }),
]);

export const FREE_AI_MODEL_IDS = Object.freeze(FREE_AI_MODEL_CATALOG.map(model => model.id));
export const FREE_AI_RANDOM_MODEL_IDS = Object.freeze(FREE_AI_MODEL_CATALOG.filter(model => model.random).map(model => model.id));
export const FREE_AI_RANDOM_MODEL = "random:free";
export const FREE_AI_MAX_MODEL_CHOICES = 4;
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
