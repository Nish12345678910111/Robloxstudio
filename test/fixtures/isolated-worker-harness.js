import { runBrowserTool } from "../../cloudflare-pages/src/shared/tempaichat-tools.js";

const firstCode = new URLSearchParams(location.search).get("code") || 'console.log("isolated worker output"); return { answer: 42 };';
let outcome;
try {
  const result = await runBrowserTool("javascript_sandbox", { code: firstCode });
  outcome = { kind: "success", content: result.content };
} catch (error) {
  outcome = { kind: "error", message: String(error?.message || error) };
}
document.querySelector("#result").textContent = JSON.stringify(outcome);
