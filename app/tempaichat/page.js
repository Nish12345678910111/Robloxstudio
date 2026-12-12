import TempAIChatPage from "../../cloudflare-pages/src/shared/TempAIChatPage.jsx";

export const metadata = {
  title: "Nish AI Chat",
  description: "A private AI conversation with browser-saved history, helpful tools, and downloadable files.",
  robots: { index: false, follow: false },
};

export default function NishAIChatPage() {
  return <TempAIChatPage />;
}
