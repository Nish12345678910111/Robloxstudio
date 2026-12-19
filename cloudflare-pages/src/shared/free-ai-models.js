// Provider-neutral model aliases accepted by the password-free Free AI API.
// Keep this public list independent of upstream provider IDs and credentials.
export const FREE_AI_MODEL_IDS = Object.freeze([
  "auto:free",
  "gpt-oss-20b",
]);

export const FREE_AI_RANDOM_MODEL = "random:free";
export const FREE_AI_MAX_MODEL_CHOICES = 4;
export const FREE_AI_PAGE_PATH = "/nishaichat/free_ai/web";
export const FREE_AI_API_PATH = `${FREE_AI_PAGE_PATH}/api`;
export const FREE_AI_MODEL_DOCUMENT_PATH = `${FREE_AI_PAGE_PATH}/documents/models`;
