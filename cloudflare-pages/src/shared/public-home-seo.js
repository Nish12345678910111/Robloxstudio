import { NISH_DEVTOOLS_SITE_ORIGIN, NISH_DEVTOOLS_TOOL_COUNT } from "./nish-devtools-seo.js";
import { NISH_DISCORD_TOOLS } from "./nish-discord-tools-seo.js";
import { PRODUCTION_SUITES } from "./productionsRegistry.ts";

export const CLOUDFLARE_HOME_SEO = Object.freeze({
  title: "Nish Productions | AI, PDF, Discord, DevTools & BloxForge",
  description: `Explore AI Chat, PDF Studio, ${NISH_DEVTOOLS_TOOL_COUNT}+ DevTools, ${NISH_DISCORD_TOOLS.length} Discord tools, and ${PRODUCTION_SUITES.length} browser-only suites for gaming, creators, security, web, and study.`,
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
