import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const TEXT_SHARE_PAGE_PATH = "/nish1/text-share/";

export const TEXT_SHARE_PAGE_META = Object.freeze({
  title: "Text Share — Share Text with a Link | Nish Productions",
  description: "Create a shareable text link, add an optional password, and manage or expire your text. Shares are automatically deleted after 30 days.",
  keywords: Object.freeze(["share text online", "text sharing link", "password protected text share", "temporary paste tool", "Nish Text Share"]),
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${TEXT_SHARE_PAGE_PATH}`,
  siteName: "Nish Productions",
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        name: "Nish Text Share",
        description: "Create a shareable text link with an optional password and a 30-day automatic deletion period.",
        url: `${NISH_DEVTOOLS_SITE_ORIGIN}${TEXT_SHARE_PAGE_PATH}`,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any modern web browser",
        browserRequirements: "JavaScript enabled",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          { "@type": "Question", name: "How long does a text share last?", acceptedAnswer: { "@type": "Answer", text: "Each share expires and is automatically deleted 30 days after it is created. You can expire it sooner from the owner controls." } },
          { "@type": "Question", name: "Can I protect a share?", acceptedAnswer: { "@type": "Answer", text: "Yes. Add an optional password when creating or editing a share. Anyone with an unprotected share link can read its text." } },
          { "@type": "Question", name: "Do I need an account?", acceptedAnswer: { "@type": "Answer", text: "No. Anonymous sharing is available. Anonymous owner controls are saved in the browser where the share was created; signing in keeps your share list with your account." } },
        ],
      },
    ],
  }),
});
