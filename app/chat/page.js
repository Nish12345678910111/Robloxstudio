import UsersChatPage from "../../cloudflare-pages/src/shared/UsersChatPage.jsx";

export const metadata = {
  title: "Nish Chat",
  description: "Find members, manage friend requests, and message privately with your Cloud Phone account.",
  robots: { index: false, follow: false },
};

export default function NishChatPage() {
  return <UsersChatPage />;
}
