const NISH_AI_API_URL = "https://nishproductions.pages.dev/nishaichat/api/";
const NISH_AI_VISION_URL = "https://nishproductions.pages.dev/nishaichat/vision";
const API_RESPONSE_MAX_BYTES = 16 * 1024 * 1024;
const API_ERROR_MAX_BYTES = 32 * 1024;
const MAX_SSE_EVENT_CHARS = 12 * 1024 * 1024;
const MAX_ANSWER_CHARS = 24_000;
const MAX_HANDOFFS_PER_TURN = 4;
const MAX_TELEGRAM_ARTIFACT_BYTES = 6 * 1024 * 1024;
const MAX_TELEGRAM_ARTIFACT_TOTAL_BYTES = 12 * 1024 * 1024;
const MAX_TELEGRAM_ARTIFACT_COUNT = 3;
const HANDOFF_TOOL_NAMES = new Set(["run_virtual_cli", "run_curl"]);
const ARTIFACT_MEDIA_TYPES = new Set([
  "application/pdf", "application/zip", "application/json", "application/xml",
  "text/plain", "text/markdown", "text/html", "text/css", "text/javascript",
  "text/csv;charset=utf-8", "image/svg+xml", "image/png", "image/jpeg", "image/webp",
]);
const encoder = new TextEncoder();

export class NishAITelegramClientError extends Error {
  constructor(message, code = "NISH_AI_TELEGRAM_UPSTREAM") {
    super(message);
    this.name = "NishAITelegramClientError";
    this.code = code;
  }
}

function safeFilename(value) {
  const base = String(value || "file").replaceAll("\\", "/").split("/").at(-1) || "file";
  const cleaned = base.normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").trim().replace(/[. ]+$/g, "").slice(0, 140);
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : "generated-file.txt";
}

function decodeStandardBase64(value, maximumBytes) {
  if (typeof value !== "string" || !value || value.length > Math.ceil(maximumBytes / 3) * 4 || value.length % 4 !== 0) return null;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const decodedByteLength = (value.length / 4) * 3 - padding;
  if (!decodedByteLength || decodedByteLength > maximumBytes) return null;
  const encodedLength = value.length - padding;
  if ((padding === 1 && encodedLength % 4 !== 3) || (padding === 2 && encodedLength % 4 !== 2)) return null;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let index = 0; index < encodedLength; index++) {
    const code = value.charCodeAt(index);
    const valid = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 43 || code === 47;
    if (!valid) return null;
  }
  const finalSextet = padding ? alphabet.indexOf(value[encodedLength - 1]) : 0;
  if (padding && (finalSextet & (padding === 2 ? 15 : 3)) !== 0) return null;
  try {
    const binary = atob(value);
    if (binary.length !== decodedByteLength) return null;
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch { return null; }
}

function decodeArtifact(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.content !== "string") return null;
  const mediaType = String(value.mediaType || "").trim().toLowerCase();
  if (!ARTIFACT_MEDIA_TYPES.has(mediaType)) return null;
  const filename = safeFilename(value.filename);
  let bytes;
  if (value.encoding === "base64") {
    bytes = decodeStandardBase64(value.content, MAX_TELEGRAM_ARTIFACT_BYTES);
    if (!bytes) return null;
  } else if (value.encoding === undefined || value.encoding === "utf-8") {
    if (value.content.length > MAX_TELEGRAM_ARTIFACT_BYTES) return null;
    bytes = encoder.encode(value.content);
    if (bytes.byteLength > MAX_TELEGRAM_ARTIFACT_BYTES) return null;
  } else {
    return null;
  }
  return {
    id: typeof value.id === "string" && value.id.length <= 120 ? value.id : "",
    filename,
    mediaType,
    bytes,
  };
}

function sanitizeToolTrace(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0, 24).flatMap(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const name = typeof item.name === "string" && /^[a-z][a-z0-9_]{0,63}$/i.test(item.name) ? item.name : "";
    const status = ["running", "handoff", "complete", "failed"].includes(item.status) ? item.status : "";
    const callId = typeof item.callId === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(item.callId) ? item.callId : "";
    if (!name || !status || !callId || seen.has(callId)) return [];
    seen.add(callId);
    const summary = typeof item.summary === "string"
      ? item.summary.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)
      : "";
    return [{ callId, name, status, summary }];
  });
}

function parseHandoff(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.continuation) || !Array.isArray(value.calls) ||
      value.calls.length < 1 || value.calls.length > 20 || value.continuation.length > 64) {
    throw new NishAITelegramClientError("The AI service returned an invalid client-tool handoff.", "NISH_AI_TELEGRAM_PROTOCOL");
  }
  let continuationBytes;
  try { continuationBytes = encoder.encode(JSON.stringify(value.continuation)).byteLength; }
  catch { continuationBytes = Infinity; }
  if (continuationBytes > 180_000) {
    throw new NishAITelegramClientError("The AI service returned an oversized client-tool handoff.", "NISH_AI_TELEGRAM_PROTOCOL");
  }
  const seen = new Set();
  const calls = value.calls.map(call => {
    if (!call || typeof call !== "object" || Array.isArray(call) || !Number.isSafeInteger(call.id) || call.id < 1 ||
        typeof call.callId !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(call.callId) ||
        typeof call.name !== "string" || !HANDOFF_TOOL_NAMES.has(call.name) ||
        !call.args || typeof call.args !== "object" || Array.isArray(call.args) || seen.has(call.callId)) {
      throw new NishAITelegramClientError("The AI service returned an unsupported client-tool handoff.", "NISH_AI_TELEGRAM_PROTOCOL");
    }
    seen.add(call.callId);
    return { id: call.id, callId: call.callId, name: call.name, args: call.args };
  });
  return { continuation: value.continuation, calls };
}

async function readBoundedJson(response, maximumBytes = API_ERROR_MAX_BYTES) {
  if (!response.body) return null;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maximumBytes) {
    try { await response.body.cancel(); } catch {}
    return null;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

function appendBounded(current, value, maximum = MAX_ANSWER_CHARS) {
  if (typeof value !== "string" || !value) return current;
  if (current.length >= maximum) return current;
  const remaining = maximum - current.length;
  return current + value.slice(0, remaining);
}

async function readSseEvents(response, { onEvent, maximumBytes = API_RESPONSE_MAX_BYTES } = {}) {
  if (!response.body) throw new NishAITelegramClientError("The AI service returned an empty stream.");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maximumBytes) {
    try { await response.body.cancel(); } catch {}
    throw new NishAITelegramClientError("The AI response exceeded the Telegram client size limit.", "NISH_AI_TELEGRAM_TOO_LARGE");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let totalBytes = 0;
  const dispatch = block => {
    const data = block.split(/\r?\n/)
      .filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data || data.trim() === "[DONE]") return;
    let event;
    try { event = JSON.parse(data); } catch { return; }
    if (event && typeof event === "object" && !Array.isArray(event)) onEvent(event);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        throw new NishAITelegramClientError("The AI response exceeded the Telegram client size limit.", "NISH_AI_TELEGRAM_TOO_LARGE");
      }
      buffer += decoder.decode(value, { stream: true });
      while (true) {
        const separator = /\r?\n\r?\n/.exec(buffer);
        if (!separator) break;
        const block = buffer.slice(0, separator.index);
        buffer = buffer.slice(separator.index + separator[0].length);
        dispatch(block);
      }
      if (buffer.length > MAX_SSE_EVENT_CHARS) {
        await reader.cancel();
        throw new NishAITelegramClientError("The AI service returned an oversized event.", "NISH_AI_TELEGRAM_TOO_LARGE");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally { try { reader.releaseLock(); } catch {} }
}

function rejectedHandoffResults(handoff) {
  return handoff.calls.map(call => ({
    id: call.callId,
    name: call.name,
    ok: false,
    error: call.name === "run_curl"
      ? "The Telegram client does not perform client-side HTTP requests. No network request was made."
      : "The Telegram client does not execute CLI commands. No command was run.",
    summary: "Rejected safely without execution.",
  }));
}

async function requestAiStream({ fetchImpl, token, body, signal, apiUrl }) {
  const response = await fetchImpl(apiUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    const status = response.status;
    try { await response.body?.cancel(); } catch {}
    throw new NishAITelegramClientError(
      status === 401 ? "The Telegram AI client is not authorized." :
        status === 429 ? "The AI service is rate limited. Please wait and try again." :
          status === 413 ? "This request is too large. Remove some chat history or attachments and try again." :
            "Nish AI could not accept this request right now.",
      status === 401 ? "NISH_AI_TELEGRAM_UNAUTHORIZED" : status === 429 ? "NISH_AI_TELEGRAM_RATE_LIMITED" : "NISH_AI_TELEGRAM_UPSTREAM",
    );
  }
  if (!String(response.headers.get("content-type") || "").toLowerCase().includes("text/event-stream")) {
    try { await response.body?.cancel(); } catch {}
    throw new NishAITelegramClientError("The AI service returned an unexpected response.", "NISH_AI_TELEGRAM_PROTOCOL");
  }
  return response;
}

/**
 * Call the stateless direct Bearer API. Client-owned CLI/curl handoffs are
 * explicitly rejected with matching results; this Telegram integration never
 * executes a shell command or makes arbitrary client-side network requests.
 */
export async function callNishAIFromTelegram({
  body,
  token,
  fetchImpl = fetch,
  signal,
  apiUrl = NISH_AI_API_URL,
  maximumHandoffs = MAX_HANDOFFS_PER_TURN,
} = {}) {
  if (!token || typeof token !== "string") throw new NishAITelegramClientError("The Telegram AI client is not configured.", "NISH_AI_TELEGRAM_CONFIG");
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new NishAITelegramClientError("The AI request is invalid.", "NISH_AI_TELEGRAM_REQUEST");
  const baseBody = { ...body };
  let requestBody = baseBody;
  let handoffs = 0;
  let current = { content: "", done: false, error: false, incomplete: false, handoff: null, toolsUsed: [], skippedArtifacts: 0 };
  const artifactIds = new Set();
  const collectedArtifacts = [];
  let totalArtifactBytes = 0;
  let skippedArtifacts = 0;

  while (true) {
    const response = await requestAiStream({ fetchImpl, token, body: requestBody, signal, apiUrl });
    const turn = { content: "", done: false, error: false, incomplete: false, handoff: null, toolsUsed: [], skippedArtifacts: 0 };
    await readSseEvents(response, {
      onEvent(event) {
        if (event.type === "content" && typeof event.delta === "string") {
          turn.content = appendBounded(turn.content, event.delta);
        } else if (event.type === "reset") {
          // Provider/request resets invalidate earlier streamed text; the bot
          // buffers until completion, so it can discard it without a UI edit.
          turn.content = "";
        } else if (event.type === "handoff") {
          if (turn.handoff) throw new NishAITelegramClientError("The AI service returned more than one handoff in a response.", "NISH_AI_TELEGRAM_PROTOCOL");
          turn.handoff = parseHandoff(event);
        } else if (event.type === "tools_used") {
          turn.toolsUsed = sanitizeToolTrace(event.tools);
        } else if (event.type === "done") {
          turn.done = true;
          if (Array.isArray(event.toolsUsed)) turn.toolsUsed = sanitizeToolTrace(event.toolsUsed);
        } else if (event.type === "error") {
          turn.error = true;
        } else if (event.type === "incomplete") {
          turn.incomplete = true;
        } else if (event.type === "artifact") {
          const artifact = decodeArtifact(event.artifact);
          if (!artifact || collectedArtifacts.length >= MAX_TELEGRAM_ARTIFACT_COUNT || totalArtifactBytes + artifact.bytes.byteLength > MAX_TELEGRAM_ARTIFACT_TOTAL_BYTES) {
            turn.skippedArtifacts++;
            return;
          }
          const key = artifact.id || `${artifact.filename}:${artifact.bytes.byteLength}`;
          if (artifactIds.has(key)) return;
          artifactIds.add(key);
          totalArtifactBytes += artifact.bytes.byteLength;
          collectedArtifacts.push(artifact);
        }
      },
    });
    skippedArtifacts += turn.skippedArtifacts;
    current = { ...turn, skippedArtifacts };
    if (!turn.handoff) break;
    if (handoffs >= maximumHandoffs) {
      current = { ...current, error: true, done: false, handoff: null, content: "" };
      break;
    }
    handoffs++;
    requestBody = {
      ...baseBody,
      continuation: turn.handoff.continuation,
      clientToolResults: rejectedHandoffResults(turn.handoff),
    };
  }

  return {
    ok: current.done && !current.error,
    content: current.content,
    incomplete: current.incomplete,
    toolsUsed: current.toolsUsed,
    artifacts: collectedArtifacts,
    skippedArtifacts: current.skippedArtifacts,
    handoffs,
    errorCode: current.error ? "NISH_AI_TELEGRAM_UPSTREAM" : "",
  };
}

/** Pass one already-bounded image to the existing authenticated direct vision API. */
export async function describeTelegramImage({ imageBase64, mediaType, token, fetchImpl = fetch, signal, visionUrl = NISH_AI_VISION_URL } = {}) {
  if (!token || typeof token !== "string") throw new NishAITelegramClientError("The Telegram AI client is not configured.", "NISH_AI_TELEGRAM_CONFIG");
  const response = await fetchImpl(visionUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({ imageBase64, mediaType }),
    cache: "no-store",
    redirect: "error",
    signal,
  });
  const payload = await readBoundedJson(response);
  if (!response.ok || payload?.ok !== true || typeof payload.description !== "string" || payload.description.length > 12_000) {
    throw new NishAITelegramClientError("Nish AI could not analyze this image. Check its format and size, then try again.", "NISH_AI_TELEGRAM_VISION");
  }
  return payload.description;
}

export const TELEGRAM_AI_CLIENT_LIMITS = Object.freeze({
  maxResponseBytes: API_RESPONSE_MAX_BYTES,
  maxAnswerCharacters: MAX_ANSWER_CHARS,
  maxArtifactBytes: MAX_TELEGRAM_ARTIFACT_BYTES,
  maxHandoffs: MAX_HANDOFFS_PER_TURN,
});
