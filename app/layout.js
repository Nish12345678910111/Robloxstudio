import "../cloudflare-pages/src/shared/globals.css";
import SiteAccessibilityFrame from "../cloudflare-pages/src/shared/SiteAccessibilityFrame.jsx";
import ClientIssueMonitor from "../cloudflare-pages/src/shared/ClientIssueMonitor.jsx";

export const dynamic = "force-dynamic";

export const metadata = {
  title: { default: "Nish Productions", template: "%s | Nish Productions" },
  description: "Explore Nish Productions: web tools, experiments, and projects made by nishgamerr.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return <html lang="en"><body><ClientIssueMonitor /><SiteAccessibilityFrame>{children}</SiteAccessibilityFrame></body></html>;
}
