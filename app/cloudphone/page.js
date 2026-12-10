import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Dashboard from "../../cloudflare-pages/src/shared/Dashboard.jsx";
import { COOKIE, parseSession, tokenConfigured } from "../../functions/_lib/auth.js";
import { findUserById } from "../../functions/_lib/db.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function CloudPhoneDashboardPage() {
  const env = process.env;
  const session = await parseSession((await cookies()).get(COOKIE)?.value, env);
  const user = session ? await findUserById(session.id, env).catch(() => null) : null;
  if (!user || Number(user.session_version ?? 1) !== session.sessionVersion) redirect("/cloudphone/login");
  const { session_version: _sessionVersion, ...account } = user;
  return <Dashboard user={account} tokenReady={tokenConfigured(env)} />;
}
