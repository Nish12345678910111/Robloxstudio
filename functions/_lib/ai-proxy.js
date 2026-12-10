export const AI_PROVIDER_KEY_HEADER = "x-ncp-ai-provider-key";

export function envWithTrustedAIProviderKey(request, env, trustedPagesProxy) {
  if (!trustedPagesProxy) return env;
  const providerKey = String(request.headers.get(AI_PROVIDER_KEY_HEADER) || "").trim();
  return providerKey ? { ...env, BAZAARLINK_API_KEY: providerKey } : env;
}
