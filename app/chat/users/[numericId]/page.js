import UsersChatPage from "../../../../cloudflare-pages/src/shared/UsersChatPage.jsx";

export const metadata = {
  title: "Private chat",
  description: "Continue a private Nish Chat conversation.",
  robots: { index: false, follow: false },
};

export default async function UserChatPage({ params }) {
  const { numericId } = await params;
  return <UsersChatPage initialUserId={numericId} />;
}
