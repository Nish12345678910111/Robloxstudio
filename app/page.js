import CloudPhoneDashboard from "./cloudphone/CloudPhoneDashboard.jsx";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = {
  title: "Cloud Phone",
  robots: { index: false, follow: false },
};

export default function RootPage() {
  return <CloudPhoneDashboard returnTo="/" />;
}
