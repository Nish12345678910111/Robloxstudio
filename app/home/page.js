import PublicHome from "../../cloudflare-pages/src/shared/PublicHome.jsx";

export const metadata = {
  title: "Nish Cloud Phone — Android in your browser | Nish Productions",
  description: "Launch and manage a private cloud Android session from your browser with Nish Cloud Phone.",
};

export default function PublicHomePage() {
  return <PublicHome deployment="vercel" />;
}
