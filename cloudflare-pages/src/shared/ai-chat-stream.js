export const AI_CHAT_STREAM_IDLE_TIMEOUT_MS = 45_000;

export function createAIStreamIdleTimeoutError(timeoutMs = AI_CHAT_STREAM_IDLE_TIMEOUT_MS) {
  const seconds = Math.max(1, Math.ceil(Number(timeoutMs) / 1_000));
  const error = new Error(`The AI stream stopped sending progress for ${seconds} seconds. Continue to resume; any browser operation with an unknown result will not be replayed.`);
  error.name = "AIStreamIdleTimeoutError";
  error.code = "AI_STREAM_IDLE_TIMEOUT";
  error.timeoutMs = Number(timeoutMs);
  return error;
}

export function createAIStreamHeadersTimeoutError(timeoutMs = 30_000) {
  const seconds = Math.max(1, Math.ceil(Number(timeoutMs) / 1_000));
  const error = new Error(`The AI service did not open a response stream within ${seconds} seconds. Continue to retry; any browser operation with an unknown result will not be replayed.`);
  error.name = "AIStreamHeadersTimeoutError";
  error.code = "AI_STREAM_HEADERS_TIMEOUT";
  error.timeoutMs = Number(timeoutMs);
  return error;
}

async function cancelReaderQuietly(reader, reason) {
  try { await reader?.cancel?.(reason); } catch {}
}

export async function readAIEventStream(response, onEvent, { idleTimeoutMs = AI_CHAT_STREAM_IDLE_TIMEOUT_MS } = {}) {
  if (!response?.body) throw new Error("The AI stream was empty.");
  if (typeof onEvent !== "function") throw new TypeError("An AI stream event handler is required.");
  const timeoutMs = Number(idleTimeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new RangeError("AI stream idle timeout must be a positive number of milliseconds.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEvent = false;
  const dispatch = eventText => {
    const data = eventText.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data) return false;
    let event;
    try { event = JSON.parse(data); } catch { return false; }
    onEvent(event);
    terminalEvent = event.type === "done" || event.type === "error" || event.type === "handoff";
    return terminalEvent;
  };
  try {
    while (true) {
      let timeoutId;
      let next;
      try {
        next = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timeoutId = setTimeout(() => reject(createAIStreamIdleTimeoutError(timeoutMs)), timeoutMs);
          }),
        ]);
      } finally {
        clearTimeout(timeoutId);
      }
      const { value, done } = next;
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      let boundary;
      let shouldStop = false;
      while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const eventText = buffer.slice(0, boundary);
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
        buffer = buffer.slice(boundary + separator.length);
        if (dispatch(eventText)) { shouldStop = true; break; }
      }
      if (shouldStop || terminalEvent) {
        await cancelReaderQuietly(reader);
        return;
      }
      if (done) {
        if (buffer.trim()) dispatch(buffer);
        break;
      }
    }
  } catch (error) {
    await cancelReaderQuietly(reader, error);
    throw error;
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}
