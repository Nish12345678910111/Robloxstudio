import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { FREE_AI_DOCUMENTS_PATH, FREE_AI_MODEL_DOCUMENT_PATH, FREE_AI_PAGE_PATH } from "./free-ai-models.js";

export { FREE_AI_PAGE_PATH };
export const FREE_AI_PAGE_META = Object.freeze({
  title: "Free AI Chat & API | Nish Productions",
  description: "Try a stateless, password-free AI chat and streaming JSON API. No account or phone number required.",
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_PAGE_PATH}`,
  siteName: "Nish Productions",
  keywords: ["free AI chat", "stateless AI API", "streaming AI API", "Nish Productions"],
});

export const FREE_AI_DOCUMENTS_META = Object.freeze({
  title: "Free AI Documentation | Nish Productions",
  description: "Browse the API guide, available model IDs, and privacy and availability notes for Nish Productions Free AI.",
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_DOCUMENTS_PATH}`,
  siteName: "Nish Productions",
  keywords: ["Free AI documentation", "Free AI API guide", "Nish Productions"],
});

export const FREE_AI_MODELS_META = Object.freeze({
  title: "Free AI Model IDs | Nish Productions",
  description: "Model IDs available for selection in the Nish Productions Free AI API.",
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${FREE_AI_MODEL_DOCUMENT_PATH}`,
  siteName: "Nish Productions",
  keywords: ["Free AI model IDs", "AI model selection", "Free AI API", "Nish Productions"],
});
