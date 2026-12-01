import RealtimeChat from "../../../../cloudflare-pages/src/shared/RealtimeChat.jsx";

export const metadata = {
  title: "User chat",
  description: "View a community profile and start a private conversation.",
  robots: { index: false, follow: false },
};

export default async function RealtimeUserChatPage({ params }) {
  const { numericId } = await params;
  return <RealtimeChat profileId={numericId} />;
}
