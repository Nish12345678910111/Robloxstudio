import { redirect } from "next/navigation";

export const metadata = { title: "Create account · Nish Chat", robots: { index: false, follow: false } };

export default function NishChatSignupPage() {
  redirect("/cloudphone/signup?next=%2Fchat");
}
