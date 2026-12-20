import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Dashboard from "../../cloudflare-pages/src/shared/Dashboard.jsx";
import ProductionAccessDenied from "../../cloudflare-pages/src/shared/ProductionAccessDenied.jsx";
import { COOKIE, parseSession, tokenConfigured } from "../../functions/_lib/auth.js";
import { findUserById } from "../../functions/_lib/db.js";

export default async function CloudPhoneDashboard({ returnTo = "/cloudphone" }) {
  const env = process.env;
  const session = await parseSession((await cookies()).get(COOKIE)?.value, env);
  const user = session ? await findUserById(session.id, env).catch(() => null) : null;
  if (!user || Number(user.session_version ?? 1) !== session.sessionVersion) {
    redirect(`/cloudphone/login?next=${encodeURIComponent(returnTo)}`);
  }
  const { session_version: _sessionVersion, ...account } = user;
  if (account.role !== "admin") return <ProductionAccessDenied product="Cloud Phone" />;
  return <Dashboard user={account} tokenReady={tokenConfigured(env)} />;
}
