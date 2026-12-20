import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

function makeLegalSeo(path, title, description, name, keywords) {
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${path}`;
  return Object.freeze({
    title,
    description,
    keywords: Object.freeze(keywords),
    canonical,
    siteName: "Nish Productions",
    jsonLd: Object.freeze({
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "WebPage", name, description, url: canonical },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
            { "@type": "ListItem", position: 2, name, item: canonical },
          ],
        },
      ],
    }),
  });
}

export const TERMS_SEO = makeLegalSeo(
  "/terms",
  "Terms of Service | Nish Productions",
  "Review the terms for using Nish Productions services, accounts, browser tools, Cloud Phone, chat, and AI features.",
  "Terms of Service",
  ["Nish Productions terms", "terms of service", "acceptable use", "account terms"],
);

export const PRIVACY_SEO = makeLegalSeo(
  "/privacy",
  "Privacy Policy | Nish Productions",
  "Learn how Nish Productions handles account information, browser storage, AI features, community services, and external tools.",
  "Privacy Policy",
  ["Nish Productions privacy", "privacy policy", "browser storage", "AI privacy"],
);

export function getLegalSeo(privacy = false) {
  return privacy ? PRIVACY_SEO : TERMS_SEO;
}
