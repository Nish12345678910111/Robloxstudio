const FREE_API_WINDOW_MS = 60_000;
const FREE_API_HOUR_MS = 60 * 60_000;
const FREE_API_REQUESTS_PER_MINUTE = 8;
const FREE_API_REQUESTS_PER_HOUR = 60;
const MAX_FREE_API_RATE_BUCKETS = 4_000;
const rateBuckets = new Map();

/**
 * Best-effort, isolate-local abuse throttling. Only a client address and request
 * timestamps are considered for a rolling one-hour window and expired buckets
 * are swept on the next request; prompts and request bodies are never stored.
 */
export function consumeFreeAIRateLimit(address, now = Date.now()) {
  const key = String(address || "local").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 128) || "local";
  for (const [bucket, timestamps] of rateBuckets) {
    const active = timestamps.filter(timestamp => now - timestamp < FREE_API_HOUR_MS);
    if (active.length) rateBuckets.set(bucket, active);
    else rateBuckets.delete(bucket);
  }

  const recent = rateBuckets.get(key) || [];
  const minute = recent.filter(timestamp => now - timestamp < FREE_API_WINDOW_MS);
  const limitedByMinute = minute.length >= FREE_API_REQUESTS_PER_MINUTE;
  const limitedByHour = recent.length >= FREE_API_REQUESTS_PER_HOUR;
  const limited = limitedByMinute || limitedByHour;
  const retryAfterSeconds = limitedByMinute
    ? Math.max(1, Math.ceil((minute[0] + FREE_API_WINDOW_MS - now) / 1_000))
    : limitedByHour ? Math.max(1, Math.ceil((recent[0] + FREE_API_HOUR_MS - now) / 1_000)) : 0;

  if (!limited) recent.push(now);
  if (recent.length) rateBuckets.set(key, recent);
  else rateBuckets.delete(key);

  if (rateBuckets.size > MAX_FREE_API_RATE_BUCKETS) rateBuckets.delete(rateBuckets.keys().next().value);
  return { limited, retryAfterSeconds };
}
