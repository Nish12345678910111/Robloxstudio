import { getUser } from "../_lib/auth.js";
import { clientIp, json, sameOrigin } from "../_lib/http.js";

const MAX_CAPTION_BYTES = 1_000_000;
const captionBuckets = new Map();

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (match, digits) => {
      const code = Number(digits);
      try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match; } catch { return match; }
    })
    .replace(/&#x([0-9a-f]+);/gi, (match, digits) => {
      const code = parseInt(digits, 16);
      try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match; } catch { return match; }
    });
}

export function parseYouTubeCaptionText(body) {
  const text = String(body || "").trim();
  if (!text) return "";
  try {
    const payload = JSON.parse(text);
    const events = Array.isArray(payload.events) ? payload.events : [];
    const segments = events.flatMap(event => (Array.isArray(event.segs) ? event.segs : []).map(segment => String(segment.utf8 || "")));
    if (segments.length) return segments.join("").replace(/\s+/g, " ").trim();
  } catch {}
  const fragments = [...text.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text\s*>/gi)]
    .map(match => decodeEntities(match[1].replace(/<[^>]+>/g, "")));
  return fragments.join(" ").replace(/\s+/g, " ").trim();
}

async function responseTextLimited(response, maxBytes = MAX_CAPTION_BYTES) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error("Caption response was too large.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Caption response was too large.");
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function fetchYouTubeCaptions(videoId, language = "en", fetchImpl = fetch) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ""))) throw new Error("Invalid video ID.");
  if (!/^[A-Za-z0-9-]{2,16}$/.test(String(language || ""))) throw new Error("Invalid language code.");
  const attempts = [
    { lang: language, kind: "", fmt: "json3" },
    { lang: language, kind: "asr", fmt: "json3" },
    ...(language === "en" ? [] : [{ lang: "en", kind: "", fmt: "json3" }, { lang: "en", kind: "asr", fmt: "json3" }]),
  ];
  for (const attempt of attempts) {
    let endpoint = new URL("https://www.youtube.com/api/timedtext");
    endpoint.search = new URLSearchParams({ v: videoId, lang: attempt.lang, ...(attempt.kind ? { kind: attempt.kind } : {}), fmt: attempt.fmt }).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      for (let redirects = 0; redirects <= 2; redirects++) {
        const response = await fetchImpl(endpoint.href, {
          method: "GET", redirect: "manual", signal: controller.signal,
          headers: { accept: "application/json, text/xml;q=0.9, */*;q=0.1", "user-agent": "Mozilla/5.0" },
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          try { await response.body?.cancel(); } catch {}
          if (!location || redirects === 2) break;
          const next = new URL(location, endpoint);
          if (next.protocol !== "https:" || next.port || next.hostname !== "www.youtube.com" || next.pathname !== "/api/timedtext" || next.username || next.password) break;
          endpoint = next;
          continue;
        }
        if (!response.ok) break;
        const raw = await responseTextLimited(response);
        const transcript = parseYouTubeCaptionText(raw);
        if (transcript) return { transcript: transcript.slice(0, 120_000), language: attempt.lang, provider: "YouTube public captions" };
        break;
      }
    } catch {
      // Try the next language/track format; responses contain no user credentials.
    } finally { clearTimeout(timer); }
  }
  return null;
}

function rateLimited(userId, ip, now = Date.now()) {
  const key = `${userId}:${ip}`;
  const recent = (captionBuckets.get(key) || []).filter(time => now - time < 60_000);
  if (recent.length >= 12) return true;
  recent.push(now);
  captionBuckets.set(key, recent);
  if (captionBuckets.size > 3000) {
    for (const [bucket, times] of captionBuckets) if (!times.some(time => now - time < 60_000)) captionBuckets.delete(bucket);
  }
  return false;
}

export async function onRequestGet({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  const user = await getUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (rateLimited(user.id, clientIp(request, env))) return json({ error: "Too many caption requests. Wait a minute and try again." }, 429);

  const params = new URL(request.url).searchParams;
  const videoId = String(params.get("videoId") || "").trim();
  const language = String(params.get("lang") || "en").trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return json({ error: "Enter a valid YouTube video ID." }, 400);
  if (!/^[A-Za-z0-9-]{2,16}$/.test(language)) return json({ error: "Enter a valid caption language code." }, 400);

  try {
    const captions = await fetchYouTubeCaptions(videoId, language);
    if (!captions) return json({ error: "No public captions are available for this video and language." }, 404);
    return json({ videoId, ...captions });
  } catch {
    return json({ error: "Public captions are temporarily unavailable. Please try again." }, 502);
  }
}
