import { reportServerIssue, resolveServerIssue } from "../../functions/_lib/server-issue-feed.js";

const ALLOWED_SERVICES = new Set(["ai_chat", "free_ai"]);
const REPORTED_STREAM_ERRORS = new Set(["AI_PROVIDER_FAILURE", "AI_REQUEST_FAILED"]);

function defaultSchedule(task) {
  void Promise.resolve().then(task).catch(() => {});
}

function register(task, scheduleImpl) {
  try { scheduleImpl(task); }
  catch { defaultSchedule(task); }
}

function responseWithBody(response, body) {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

function observeEventStream(response, service, env, { scheduleImpl, reportImpl, resolveImpl }) {
  if (!response.body) return response;
  let settleOutcome;
  let settled = false;
  const outcome = new Promise(resolve => { settleOutcome = resolve; });
  const settle = value => {
    if (settled) return;
    settled = true;
    settleOutcome(value);
  };
  const decoder = new TextDecoder();
  let buffer = "";
  // A tool that failed inside this otherwise successful (HTTP 200) response
  // was handled and reported to the user as a failed step. Its terminal
  // outcome is not evidence of a site-wide AI outage, however often the same
  // chat repeats it (for example pressing Continue after a failed search).
  // Only a stream error with no preceding failed tool, or an HTTP 5xx
  // response, is counted as service-unavailable evidence.
  let sawFailedTool = false;
  const inspect = block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data || data.length > 32_768) return;
    let event;
    try { event = JSON.parse(data); } catch { return; }
    if (event?.type === "tool" && event.state === "failed") sawFailedTool = true;
    else if (event?.type === "done") settle("resolved");
    else if (event?.type === "error" && REPORTED_STREAM_ERRORS.has(String(event.code || ""))) {
      settle(sawFailedTool ? null : "active");
    }
  };
  const inspectChunk = chunk => {
    try {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      if (buffer.length > 32_768) buffer = buffer.slice(-32_768);
      for (const block of blocks) inspect(block);
    } catch { /* Status monitoring never changes or delays AI output. */ }
  };
  let reader;
  try { reader = response.body.getReader(); }
  catch { return response; }
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          try {
            buffer += decoder.decode();
            if (buffer.trim()) inspect(buffer);
          } catch { /* Ignore malformed or incomplete status events. */ }
          // A missing terminal event is not evidence of a server outage; clients
          // can disconnect while the upstream request is still healthy.
          settle(null);
          controller.close();
        } else {
          inspectChunk(value);
          controller.enqueue(value);
        }
      } catch (error) {
        settle(null);
        controller.error(error);
      }
    },
    cancel(reason) {
      settle(null);
      return reader.cancel(reason);
    },
  });

  // Register within the route's request context; the task waits for the stream
  // outcome while the original bytes continue to the client unchanged.
  register(async () => {
    const result = await outcome;
    if (result === "active") await reportImpl(service, "service_unavailable", env);
    else if (result === "resolved") await resolveImpl(service, "service_unavailable", env);
  }, scheduleImpl);
  return responseWithBody(response, body);
}

/** Observe only fixed AI status outcomes; never inspect or persist stream text. */
export function observeAIServiceResponse(response, service, env = {}, {
  scheduleImpl = defaultSchedule,
  reportImpl = reportServerIssue,
  resolveImpl = resolveServerIssue,
} = {}) {
  if (!ALLOWED_SERVICES.has(service) || !(response instanceof Response)) return response;
  if (response.status >= 500) {
    register(() => reportImpl(service, "service_unavailable", env), scheduleImpl);
    return response;
  }
  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  return contentType.startsWith("text/event-stream")
    ? observeEventStream(response, service, env, { scheduleImpl, reportImpl, resolveImpl })
    : response;
}
