import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const FILE_SHARE_PAGE_PATH = "/nish1/file-share/";
const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${FILE_SHARE_PAGE_PATH}`;

export const FILE_SHARE_PAGE_META = Object.freeze({
  title: "File Share — Private File Links | Nish Productions",
  description: "Upload files to your selected storage account and create optional-password links that expire after 30 days.",
  keywords: Object.freeze(["private file share", "password-protected file link", "temporary file link", "Nish File Share"]),
  canonical,
  siteName: "Nish Productions",
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        name: "Nish File Share",
        description: "Upload files to a configured storage account and manage optional-password links that expire after 30 days.",
        url: canonical,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any modern web browser",
        browserRequirements: "JavaScript enabled",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
          { "@type": "ListItem", position: 2, name: "All Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home/productions` },
          { "@type": "ListItem", position: 3, name: "File Share", item: canonical },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          { "@type": "Question", name: "How do I upload a file?", acceptedAnswer: { "@type": "Answer", text: "Sign in, select one or more files up to 45 MiB each, then choose one of the configured storage accounts." } },
          { "@type": "Question", name: "Do share links require a password?", acceptedAnswer: { "@type": "Answer", text: "Passwords are optional. Every share expires after 30 days, and its owner can revoke the link sooner." } },
          { "@type": "Question", name: "How are my files stored?", acceptedAnswer: { "@type": "Answer", text: "Files are stored securely through Nish File Share and managed from your signed-in account. Optional share links expire after 30 days and can be revoked by the owner." } },
        ],
      },
    ],
  }),
});

export const FILE_SHARE_PUBLIC_META = Object.freeze({
  title: "Shared file | Nish Productions",
  description: "Open a file shared with a private, expiring link.",
  keywords: Object.freeze(["shared file", "private file link", "Nish File Share"]),
  canonical,
  siteName: "Nish Productions",
});
