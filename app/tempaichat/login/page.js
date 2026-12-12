import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Login from "../../../cloudflare-pages/src/shared/Login.jsx";
import { COOKIE, parseSession } from "../../../functions/_lib/auth.js";
import { dbConfigured, findUserById } from "../../../functions/_lib/db.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = { title: "Sign in · Nish AI Chat", robots: { index: false, follow: false } };

export default async function NishAIChatLoginPage() {
  const env = process.env;
  const session = await parseSession((await cookies()).get(COOKIE)?.value, env);
  const user = session && await findUserById(session.id, env).catch(() => null);
  if (session && user && Number(user.session_version ?? 1) === session.sessionVersion) redirect("/tempaichat");
  return <Login configured={dbConfigured(env)} initialMode="login" next="/tempaichat" productTitle="Nish AI Chat" />;
}
