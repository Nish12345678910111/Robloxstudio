import test from "node:test";
import assert from "node:assert/strict";
import { readAIEventStream } from "../cloudflare-pages/src/shared/ai-chat-stream.js";

const encoder = new TextEncoder();
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function sseEvent(value) {
  return `data: ${JSON.stringify(value)}\n\n`;
}

test("AI SSE reader resets its idle watchdog on heartbeat chunks and stops on a terminal event", async () => {
  const chunks = [
    sseEvent({ type: "heartbeat", elapsedMs: 0 }),
    sseEvent({ type: "content", delta: "Hello" }),
    sseEvent({ type: "done" }),
  ];
  const stream = new ReadableStream({
    async start(controller) {
      for (const [index, chunk] of chunks.entries()) {
        await delay(12);
        controller.enqueue(encoder.encode(chunk));
        if (index === chunks.length - 1) controller.close();
      }
    },
  });
  const events = [];
  await readAIEventStream(new Response(stream), event => events.push(event), { idleTimeoutMs: 40 });
  assert.deepEqual(events.map(event => event.type), ["heartbeat", "content", "done"]);
});

test("AI SSE reader fails a stalled response quickly and cancels the upstream reader", async () => {
  let cancelled = false;
  const stream = new ReadableStream({ cancel() { cancelled = true; } });
  await assert.rejects(
    readAIEventStream(new Response(stream), () => assert.fail("A stalled stream emitted no events."), { idleTimeoutMs: 15 }),
    error => error?.code === "AI_STREAM_IDLE_TIMEOUT" && error?.name === "AIStreamIdleTimeoutError",
  );
  assert.equal(cancelled, true, "idle recovery releases the stalled response body");
});

test("AI SSE reader preserves the handoff terminal event without reading a later chunk", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(sseEvent({ type: "handoff", calls: [{ callId: "browser-1" }] })));
      controller.enqueue(encoder.encode(sseEvent({ type: "done" })));
    },
    cancel() { cancelled = true; },
  });
  const events = [];
  await readAIEventStream(new Response(stream), event => events.push(event), { idleTimeoutMs: 30 });
  assert.deepEqual(events.map(event => event.type), ["handoff"]);
  assert.equal(cancelled, true);
});
