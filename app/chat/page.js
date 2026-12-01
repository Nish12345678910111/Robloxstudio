import RealtimeChat from "../../cloudflare-pages/src/shared/RealtimeChat.jsx";

export const metadata = {
  title: "Realtime Chat",
  description: "Private direct messages and group conversations.",
  robots: { index: false, follow: false },
};

export default function RealtimeChatPage() {
  return <RealtimeChat />;
}
