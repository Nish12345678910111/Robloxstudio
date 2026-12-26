import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Login from "../../../cloudflare-pages/src/shared/Login.jsx";
import { COOKIE, parseSession } from "../../../functions/_lib/auth.js";
import { dbConfigured, findUserById } from "../../../functions/_lib/db.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function safeNextPath(value) {
  const candidate = String(Array.isArray(value) ? value[0] : value || "");
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\") || /[\u0000-\u001f]/.test(candidate)) {
    return "/cloudphone";
  }
  return candidate;
}

export default async function CloudPhoneSignupPage({ searchParams }) {
  const params = await searchParams;
  const next = safeNextPath(params?.next);
  const env = process.env;
  const session = await parseSession((await cookies()).get(COOKIE)?.value, env);
  const user = session && await findUserById(session.id, env).catch(() => null);
  if (session && user && Number(user.session_version ?? 1) === session.sessionVersion) redirect(next);
  return <Login configured={dbConfigured(env)} initialMode="register" next={next} authBase="/cloudphone" />;
}
