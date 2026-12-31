import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

const HOME_URL = `${NISH_DEVTOOLS_SITE_ORIGIN}/home`;
const ORGANIZATION_ID = `${NISH_DEVTOOLS_SITE_ORIGIN}/#organization`;

const NISH_PRODUCTIONS_SITE_JSON_LD = Object.freeze({
  "@context": "https://schema.org",
  "@graph": Object.freeze([
    Object.freeze({
      "@type": "Organization",
      "@id": ORGANIZATION_ID,
      name: "Nish Productions",
      url: HOME_URL,
    }),
    Object.freeze({
      "@type": "WebSite",
      "@id": `${NISH_DEVTOOLS_SITE_ORIGIN}/#website`,
      url: HOME_URL,
      name: "Nish Productions",
      publisher: Object.freeze({ "@id": ORGANIZATION_ID }),
    }),
  ]),
});

export const CLOUDFLARE_HOME_SEO = Object.freeze({
  title: "Nish Productions | Official Website",
  description: "Explore Nish Cloud Phone, Nish Chat, and Nish AI Chat. Cloud Phone and Nish Chat are restricted to administrators; Nish AI Chat remains available.",
  keywords: [
    "Nish Productions",
    "Nish Cloud Phone",
    "administrator-only Cloud Phone",
    "Nish Chat",
    "administrator-only Nish Chat",
    "Nish AI Chat",
    "cloud Android browser app",
    "community messaging",
    "browser-based AI chat",
    "Nish AI workspace",
  ],
  canonical: HOME_URL,
  siteName: "Nish Productions",
  jsonLd: NISH_PRODUCTIONS_SITE_JSON_LD,
});
