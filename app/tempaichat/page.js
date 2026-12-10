import TempAIChatPage from "../../cloudflare-pages/src/shared/TempAIChatPage.jsx";

export const metadata = {
  title: "Temporary AI Chat",
  description: "A private, temporary AI conversation with web search and downloadable files.",
  robots: { index: false, follow: false },
};

export default function TemporaryAIChatPage() {
  return <TempAIChatPage />;
}
