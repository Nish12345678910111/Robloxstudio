import { redirect } from "next/navigation";

export const metadata = { title: "Sign in · Nish Chat", robots: { index: false, follow: false } };

export default function NishChatLoginPage() {
  redirect("/cloudphone/login?next=%2Fchat");
}
