import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { AUTO_PINGER_PAGE_PATH } from "./autopinger-routes.js";

const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${AUTO_PINGER_PAGE_PATH}`;
const faqs = [
  ["What does Auto Pinger do?", "Auto Pinger schedules bounded HTTP or HTTPS checks for public endpoints and records the latest response status, latency, and check time."],
  ["Do I need an account?", "Yes. Sign in to manage saved monitor targets; target URLs are shown only to the signed-in account that owns them."],
  ["Can I monitor private or local network addresses?", "No. Loopback, private, link-local, reserved, and cloud metadata targets are blocked. URLs containing credentials or credential-like query parameters are not accepted."],
  ["Can I pause or delete a monitor?", "Yes. Pause and resume checks at any time. A saved target is removed only when its owner explicitly deletes it."],
];

export const AUTO_PINGER_PAGE_META = Object.freeze({
  title: "Auto Pinger | Uptime Monitor | Nish Productions",
  description: "Schedule HTTP and HTTPS uptime checks for public endpoints, pause or resume monitors, and review the latest status and latency in a signed-in dashboard.",
  keywords: Object.freeze(["Auto Pinger", "uptime monitor", "website ping tool", "HTTP status monitor", "HTTPS endpoint monitor", "Nish Productions"]),
  canonical,
  siteName: "Nish Productions",
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Nish Auto Pinger",
        description: "A signed-in dashboard for scheduled public HTTP and HTTPS endpoint checks.",
        url: canonical,
        applicationCategory: "DeveloperApplication",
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
          { "@type": "ListItem", position: 3, name: "Auto Pinger", item: canonical },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: faqs.map(([question, answer]) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      },
    ],
  }),
  faqs: Object.freeze(faqs.map(item => Object.freeze(item))),
});
