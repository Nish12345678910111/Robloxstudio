export const AI_PROVIDER_KEY_HEADERS = Object.freeze({
  BAZAARLINK_API_KEY: "x-ncp-ai-provider-key",
  CEREBRAS_API_KEY: "x-ncp-ai-cerebras-key",
  DEEPSEEK_API_KEY: "x-ncp-ai-deepseek-key",
  GEMINI_API_KEY: "x-ncp-ai-gemini-key",
  GROQ_API_KEY: "x-ncp-ai-groq-key",
  OPENAI_API_KEY: "x-ncp-ai-openai-key",
  OPENROUTER_API_KEY: "x-ncp-ai-openrouter-key",
});

export function envWithTrustedAIProviderKeys(request, env, trustedPagesProxy) {
  if (!trustedPagesProxy) return env;
  const configured = Object.entries(AI_PROVIDER_KEY_HEADERS).flatMap(([key, header]) => {
    const value = String(request.headers.get(header) || "").trim();
    return value ? [[key, value]] : [];
  });
  return configured.length ? { ...env, ...Object.fromEntries(configured) } : env;
}
