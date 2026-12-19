import { NISH_DEVTOOLS_SITE_ORIGIN, NISH_DEVTOOLS_TOOL_COUNT } from "./nish-devtools-seo.js";
import { NISH_DISCORD_TOOLS } from "./nish-discord-tools-seo.js";

export const CLOUDFLARE_HOME_SEO = Object.freeze({
  title: "Nish Productions | Cloud Phone, Chat & Discord Tools",
  description: `Nish Productions: Nish Cloud Phone, Nish Chat, Nish AI Chat, ${NISH_DEVTOOLS_TOOL_COUNT}+ free Nish DevTools, and ${NISH_DISCORD_TOOLS.length} browser-only Discord tools for polls, webhooks, and timestamps.`,
  keywords: [
    "Nish Productions",
    "Nish Cloud Phone",
    "cloud Android in browser",
    "Nish Chat",
    "Nish AI Chat",
    "free browser tools",
    "online developer tools",
    "Nish DevTools",
    "Nish Discord Tools",
    "Discord webhook builder",
    "Discord poll builder",
    "Base64, PDF, video, and image tools",
  ],
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}/home`,
  siteName: "Nish Productions",
});
