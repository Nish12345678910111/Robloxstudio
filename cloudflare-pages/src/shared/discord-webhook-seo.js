import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { getBrowserToolRouteBySource } from "./browser-tools-catalog.js";

export const DISCORD_WEBHOOK_STUDIO_PATH = getBrowserToolRouteBySource("discord", { slug: "webhook-sender" })?.path || "/nishdiscordtools/webhook-sender";

export const DISCORD_WEBHOOK_STUDIO_SEO = Object.freeze({
  title: "Discord Webhook Sender & Embed Builder | Nish Productions",
  description: "Build Discord webhook messages and embeds in your browser. Inspect, edit, attach local files, and save presets; requests go directly to Discord.",
  keywords: [
    "Discord Webhook Sender",
    "Discord Embed Builder",
    "Discord webhook tester",
    "Discord webhook URL tester",
    "Discord message builder",
    "Discord webhook editor",
    "Discord embed preview",
    "send Discord webhook message",
    "client-side Discord webhook tool",
  ],
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${DISCORD_WEBHOOK_STUDIO_PATH}`,
  siteName: "Nish Productions",
  jsonLd: Object.freeze({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Discord Webhook Sender & Embed Builder",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Any device with a modern web browser",
        url: `${NISH_DEVTOOLS_SITE_ORIGIN}${DISCORD_WEBHOOK_STUDIO_PATH}`,
        description: "A client-side Discord webhook sender and rich embed builder with local presets, message editing, file attachments, and live preview.",
        browserRequirements: "A modern browser with direct cross-origin fetch support. No Nish Productions server proxy is used.",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          { "@type": "Question", name: "Does the webhook URL reach a Nish server?", acceptedAnswer: { "@type": "Answer", text: "No. The browser sends requests directly to Discord. Local presets may store the URL in this browser's localStorage only if you explicitly save them." } },
          { "@type": "Question", name: "Why can a webhook request fail in a browser?", acceptedAnswer: { "@type": "Answer", text: "Discord or the browser may block cross-origin requests through CORS. This tool has no Nish server proxy." } },
        ],
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
          { "@type": "ListItem", position: 2, name: "Discord Tools", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/nishdiscordtools` },
          { "@type": "ListItem", position: 3, name: "Discord Webhook Sender & Embed Builder", item: `${NISH_DEVTOOLS_SITE_ORIGIN}${DISCORD_WEBHOOK_STUDIO_PATH}` },
        ],
      },
    ],
  }),
});
