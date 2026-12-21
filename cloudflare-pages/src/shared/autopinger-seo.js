import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { AUTO_PINGER_PAGE_PATH } from "./autopinger-routes.js";

const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${AUTO_PINGER_PAGE_PATH}`;
const faqs = [
  ["What does Auto Pinger do?", "Auto Pinger schedules bounded HTTP or HTTPS checks for public endpoints and records the latest response status, latency, and check time. Choose a Nish Server region and compare its response time and secure CPU/RAM readings when available."],
  ["How is a Nish Server recommended?", "The recommendation compares healthy servers with both secure CPU and RAM readings, using the lower maximum utilization as the higher-capacity choice. If either reading is unavailable, that server is excluded from the utilization-based recommendation. Ties favor lower latency."],
  ["Do I need an account?", "Yes. Sign in to manage saved monitor targets; target URLs are shown only to the signed-in account that owns them."],
  ["Can I monitor private or local network addresses?", "No. Loopback, private, link-local, reserved, and cloud metadata targets are blocked. URLs containing credentials or credential-like query parameters are not accepted."],
  ["Can I pause or delete a monitor?", "Yes. Pause and resume checks at any time. A saved target is removed only when its owner explicitly deletes it."],
];

export const AUTO_PINGER_PAGE_META = Object.freeze({
  title: "Auto Pinger | Uptime Monitor | Nish Productions",
  description: "Schedule HTTP and HTTPS uptime checks for public endpoints, compare Nish Server regions, and review response latency and secure CPU/RAM usage readings.",
  keywords: Object.freeze(["Auto Pinger", "uptime monitor", "website ping tool", "HTTP status monitor", "HTTPS endpoint monitor", "Nish Server", "Nish Productions"]),
  canonical,
  siteName: "Nish Productions",
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Nish Auto Pinger",
        description: "A signed-in dashboard for scheduled public HTTP and HTTPS endpoint checks with regional Nish Servers.",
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
