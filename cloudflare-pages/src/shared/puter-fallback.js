export function isPuterFallbackEligible({ status, code, source } = {}) {
  if (["AI_NOT_CONFIGURED", "APP_RATE_LIMIT"].includes(code)) return false;
  const httpStatus = Number(status);
  return source === "provider" || httpStatus === 429 || (httpStatus >= 500 && httpStatus <= 599);
}

function extractTextPart(part) {
  if (typeof part === "string") return part;
  if (part?.type && !["text", "output_text"].includes(part.type)) return "";
  return typeof part?.text === "string" ? part.text : "";
}

export function extractPuterText(response) {
  if (typeof response === "string") return response;
  const content = response?.message?.content ?? response?.choices?.[0]?.message?.content ?? response?.text;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(extractTextPart).join("");
}

function abortError() {
  const error = new Error("Puter fallback was cancelled.");
  error.name = "AbortError";
  return error;
}

function callUntilAborted(createRequest, signal) {
  if (!signal) return Promise.resolve().then(createRequest);
  if (signal.aborted) return Promise.reject(abortError());

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });

    Promise.resolve().then(() => {
      if (signal.aborted) throw abortError();
      return createRequest();
    }).then(value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    }, error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
  });
}

async function loadPuterClient() {
  // This app only uses Puter's AI API. Disable the SDK's optional filesystem
  // cache-invalidation socket before its singleton is constructed.
  const hadSocketSetting = Object.prototype.hasOwnProperty.call(globalThis, "puter_socket_enabled");
  const previousSocketSetting = globalThis.puter_socket_enabled;
  globalThis.puter_socket_enabled = false;
  try {
    return (await import("@heyputer/puter.js")).puter;
  } finally {
    if (hadSocketSetting) globalThis.puter_socket_enabled = previousSocketSetting;
    else delete globalThis.puter_socket_enabled;
  }
}

export async function requestPuterFallback(messages, { puterClient, signal } = {}) {
  const latestMessage = Array.isArray(messages) ? messages.at(-1) : null;
  if (latestMessage?.role !== "user" || typeof latestMessage.content !== "string" || !latestMessage.content.trim()) {
    throw new TypeError("Puter fallback requires the latest user message.");
  }
  if (signal?.aborted) throw abortError();

  const client = puterClient || await loadPuterClient();
  if (!client?.ai || typeof client.ai.chat !== "function") throw new Error("Puter AI is unavailable in this browser.");
  if (signal?.aborted) throw abortError();

  // Data-minimize the AI prompt: share only this user turn, never earlier chat turns.
  // The SDK does not expose AbortSignal for ai.chat, so cancellation stops waiting
  // locally; a request already sent may still finish processing at Puter.
  const response = await callUntilAborted(
    () => client.ai.chat([{ role: "user", content: latestMessage.content }]),
    signal,
  );
  if (signal?.aborted) throw abortError();
  const text = extractPuterText(response).trim();
  if (!text) throw new Error("Puter returned no text response.");
  return text;
}
