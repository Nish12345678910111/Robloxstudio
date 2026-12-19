import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const DISCORD_WEBHOOK_STUDIO_PATH = "/discord-webhook-sender";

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
        "@type": "WebApplication",
        name: "Discord Webhook Sender & Embed Builder",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Any device with a modern web browser",
        url: `${NISH_DEVTOOLS_SITE_ORIGIN}${DISCORD_WEBHOOK_STUDIO_PATH}`,
        description: "A client-side Discord webhook sender and rich embed builder with local presets, message editing, file attachments, and live preview.",
        browserRequirements: "A modern browser with direct cross-origin fetch support. No Nish Productions server proxy is used.",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
          { "@type": "ListItem", position: 2, name: "Discord Webhook Sender & Embed Builder", item: `${NISH_DEVTOOLS_SITE_ORIGIN}${DISCORD_WEBHOOK_STUDIO_PATH}` },
        ],
      },
    ],
  }),
});
