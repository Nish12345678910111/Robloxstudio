/**
 * Read server-side provider credentials from KEY and KEY_1, KEY_2, ... slots.
 * Base keys come first, numbered slots are sorted numerically (so _2 precedes
 * _10), empty values are ignored, and duplicate secret values are attempted once.
 */
export function configuredProviderApiKeys(env, baseKey) {
  if (!env || typeof env !== "object" || typeof baseKey !== "string" || !baseKey) return [];

  const entries = [];
  const seenValues = new Set();
  const append = (envKey, apiKey) => {
    const value = String(apiKey ?? "").trim();
    if (!value || seenValues.has(value)) return;
    seenValues.add(value);
    entries.push({ envKey, apiKey: value });
  };

  append(baseKey, env[baseKey]);

  const prefix = `${baseKey}_`;
  const numbered = [];
  for (const envKey of Object.keys(env)) {
    if (!envKey.startsWith(prefix)) continue;
    const suffix = envKey.slice(prefix.length);
    if (!/^[1-9]\d*$/.test(suffix)) continue;
    const apiKey = String(env[envKey] ?? "").trim();
    if (apiKey && !seenValues.has(apiKey)) numbered.push({ envKey, suffix, apiKey });
  }

  numbered.sort((a, b) => a.suffix.length - b.suffix.length || (a.suffix < b.suffix ? -1 : a.suffix > b.suffix ? 1 : a.envKey.localeCompare(b.envKey)));
  for (const entry of numbered) append(entry.envKey, entry.apiKey);
  return entries;
}
