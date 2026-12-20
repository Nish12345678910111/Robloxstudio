import PublicHome from "../../cloudflare-pages/src/shared/PublicHome.jsx";

export const metadata = {
  title: "Nish Productions | Cloud Phone, Nish Chat & AI Chat",
  description: "Explore Nish Cloud Phone, Nish Chat, and Nish AI Chat. Cloud Phone and Nish Chat are restricted to administrators; Nish AI Chat remains available.",
  keywords: ["Nish Productions", "Nish Cloud Phone", "Nish Chat", "Nish AI Chat", "administrator-only Cloud Phone", "administrator-only Nish Chat"],
};

export default function PublicHomePage() {
  return <PublicHome deployment="vercel" />;
}
