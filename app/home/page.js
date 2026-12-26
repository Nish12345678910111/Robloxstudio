import { after } from "next/server.js";
import PublicHome from "../../cloudflare-pages/src/shared/PublicHome.jsx";
import { readPresenceSnapshot } from "../../functions/_lib/presence.js";
import { reportServerIssue, resolveServerIssue } from "../../functions/_lib/server-issue-feed.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata = {
  title: "Nish Productions | Cloud Phone, Nish Chat & AI Chat",
  description: "Explore Nish Cloud Phone, Nish Chat, and Nish AI Chat. Cloud Phone and Nish Chat are restricted to administrators; Nish AI Chat remains available.",
  keywords: ["Nish Productions", "Nish Cloud Phone", "Nish Chat", "Nish AI Chat", "administrator-only Cloud Phone", "administrator-only Nish Chat"],
};

function scheduleTelemetryOutcome(available) {
  const task = () => available
    ? resolveServerIssue("telemetry", "service_unavailable", process.env)
    : reportServerIssue("telemetry", "service_unavailable", process.env);
  try { after(task); }
  catch { void Promise.resolve().then(task).catch(() => {}); }
}

export default async function PublicHomePage() {
  let presence = { available: false, status: "unavailable" };
  try {
    const snapshot = await readPresenceSnapshot({ env: process.env, trustedVercelProxy: true });
    const available = Number.isSafeInteger(snapshot.totalVisits) && Number.isSafeInteger(snapshot.liveNow);
    presence = { ...snapshot, available, status: available ? "available" : "unavailable" };
    scheduleTelemetryOutcome(available);
  } catch {
    scheduleTelemetryOutcome(false);
    // The public homepage remains available when the shared telemetry store is down.
  }
  return <PublicHome deployment="vercel" presence={presence} />;
}
