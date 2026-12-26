import PublicHome from "../../cloudflare-pages/src/shared/PublicHome.jsx";
import { readPresenceSnapshot } from "../../functions/_lib/presence.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata = {
  title: "Nish Productions | Cloud Phone, Nish Chat & AI Chat",
  description: "Explore Nish Cloud Phone, Nish Chat, and Nish AI Chat. Cloud Phone and Nish Chat are restricted to administrators; Nish AI Chat remains available.",
  keywords: ["Nish Productions", "Nish Cloud Phone", "Nish Chat", "Nish AI Chat", "administrator-only Cloud Phone", "administrator-only Nish Chat"],
};

export default async function PublicHomePage() {
  let presence = { available: false, status: "unavailable" };
  try {
    const snapshot = await readPresenceSnapshot({ env: process.env, trustedVercelProxy: true });
    presence = {
      ...snapshot,
      available: Number.isSafeInteger(snapshot.totalVisits) && Number.isSafeInteger(snapshot.liveNow),
      status: "available",
    };
  } catch {
    // The public homepage remains available when the shared telemetry store is down.
  }
  return <PublicHome deployment="vercel" presence={presence} />;
}
