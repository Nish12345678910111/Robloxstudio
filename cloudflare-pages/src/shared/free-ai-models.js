// Provider-neutral public IDs accepted by the password-free Free AI API.
// The server maps these aliases to its isolated, server-managed provider pool.
// Specialized safety classifiers are explicit-only and never enter random:free.
export const FREE_AI_MODEL_CATALOG = Object.freeze([
  Object.freeze({
    id: "auto:free",
    label: "Automatic free route",
    description: "A provider-managed route for a currently available free model; upstream routing can change.",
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
  Object.freeze({
    id: "qwen-3.8-27b",
    label: "Qwen 3.8 27B",
    description: "A multimodal general-purpose model with reasoning, coding, and dialogue modes.",
    random: false,
  }),
  Object.freeze({
    id: "kimi-k2-instruct-0905",
    label: "Kimi K2 Instruct 0905",
    description: "A long-context model for agentic tasks, coding, and problem solving.",
    random: false,
  }),
  Object.freeze({
    id: "kimi-k2-instruct",
    label: "Kimi K2 Instruct",
    description: "A long-context general-purpose model with reasoning and tool-use support.",
    random: false,
  }),
  Object.freeze({
    id: "llama-4-maverick",
    label: "Llama 4 Maverick",
    description: "A multimodal model for text, image understanding, and tool-assisted tasks.",
    random: false,
  }),
  Object.freeze({
    id: "gpt-oss-safeguard-20b",
    label: "GPT-OSS Safeguard 20B · safety classification",
    description: "A specialized policy-based safety classifier, not a general-purpose chat model.",
    random: false,
  }),
  Object.freeze({
    id: "llama-guard-4-12b",
    label: "Llama Guard 4 12B · content moderation",
    description: "A specialized text and image content-safety classifier, not a general-purpose chat model.",
    random: false,
  }),
  Object.freeze({
    id: "llama-prompt-guard-2-22m",
    label: "Llama Prompt Guard 2 22M · prompt security",
    description: "A small classifier for detecting prompt-injection and jailbreak attempts.",
    random: false,
  }),
  Object.freeze({
    id: "llama-prompt-guard-2-86m",
    label: "Llama Prompt Guard 2 86M · prompt security",
    description: "A larger classifier for detecting prompt-injection and jailbreak attempts.",
    random: false,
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
