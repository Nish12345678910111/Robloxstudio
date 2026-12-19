const expectedBranch = "arena/defeff63-robloxstudio";
const hosts = ["bazaarlink.ai", "api.bazaarlink.ai"];

if (process.env.VERCEL_ENV !== "production" || process.env.VERCEL_GIT_COMMIT_REF !== expectedBranch) {
  console.log("[bazaarlink-host-probe] skipped outside the authorized production build");
  process.exit(0);
}

const apiKey = process.env.BAZAARLINK_API_KEY;
if (!apiKey) {
  console.log(JSON.stringify({ event: "bazaarlink-host-probe", outcome: "missing_production_configuration" }));
  process.exit(1);
}

async function readJsonBounded(response, maxBytes = 64 * 1024) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

let anyWorkingHost = false;
for (const host of hosts) {
  let httpStatus = null;
  let validCompletion = false;
  let outcome = "network_error";
  try {
    const response = await fetch(`https://${host}/api/v1/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        model: "auto:free",
        messages: [{ role: "user", content: "Reply exactly with OK." }],
        max_tokens: 8,
        stream: false,
      }),
    });
    httpStatus = response.status;
    if (!response.ok) {
      outcome = `http_${response.status}`;
      await response.body?.cancel().catch(() => {});
    } else {
      const payload = await readJsonBounded(response);
      validCompletion = typeof payload?.choices?.[0]?.message?.content === "string"
        && payload.choices[0].message.content.trim().length > 0;
      outcome = validCompletion ? "valid_completion" : "invalid_or_oversized_response";
    }
  } catch (error) {
    outcome = error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "network_error";
  }
  anyWorkingHost ||= validCompletion;
  console.log(JSON.stringify({ event: "bazaarlink-host-probe", host, httpStatus, outcome, validCompletion }));
}

if (!anyWorkingHost) process.exitCode = 1;
