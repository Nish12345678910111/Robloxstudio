import { NISH_DEVTOOLS_SITE_ORIGIN, NISH_DEVTOOLS_TOOL_COUNT } from "./nish-devtools-seo.js";
import { NISH_DISCORD_TOOLS } from "./nish-discord-tools-seo.js";
import { getProductionPath, HOME_PRODUCTIONS_PATH, PRODUCTION_SUITES } from "./productionsRegistry.ts";
import { TRACKED_ACCOUNT_PRODUCTIONS } from "./trackedAccountProductions.js";

export const PRODUCTION_DIRECTORY_SEARCH_INTENT_KEYWORDS = Object.freeze([
  "free pdf merge and split tools online",
  "compress PDF in browser without upload",
  "resize and convert images online free",
  "make animated GIFs from images online",
  "trim audio clips in browser",
  "trim video online without software",
  "private notes app in browser",
  "online to do list and task planner",
  "free pomodoro focus and break timer",
  "habit tracker with weekly report",
  "free QR code generator online",
  "JSON formatter and validator online",
  "compare text documents online",
  "regular expression tester online",
  "secure password and UUID generator",
  "WCAG contrast checker online",
  "CSS gradient and box shadow generator",
  "API tester with direct browser requests",
  "HTML and CSS formatter online",
  "CSV to JSON and JSON to CSV converter",
  "content calendar and hashtag organizer",
  "Roblox Luau and Color3 tools",
  "Minecraft server command generators",
  "browser based AI prompt tools",
]);

export const EXISTING_PRODUCTIONS = Object.freeze([
  { name: "Nish Auto Pinger", shortName: "Auto Pinger", description: "Monitor public HTTP and HTTPS endpoints with scheduled checks, pause controls, and recent status and latency.", category: "Developer & Security", href: "/nish1/autopinger/bot", icon: "⌁", count: "Uptime checks", badge: "Account", searchTerms: "uptime monitor website ping HTTP status endpoint monitor scheduled checks" },
  { name: "Nish Text Share", shortName: "Text Share", description: "Create a shareable text link with optional password protection, owner controls, and automatic deletion after 30 days.", category: "Developer & Security", href: "/nish1/text-share/", icon: "↗", count: "30-day text links", badge: "Share", searchTerms: "share text online text sharing link password protected paste temporary snippet share text link copy content expire now" },
  ...TRACKED_ACCOUNT_PRODUCTIONS,
  { name: "Nish AI Chat", shortName: "AI Chat", description: "Chat, search, and create with AI in a connected workspace.", category: "AI & Creators", href: "/nishaichat", icon: "✧", count: "AI workspace", badge: "AI" },
  { name: "Nish PDF Studio", shortName: "PDF Studio", description: "Work with PDF files in a browser-first document workspace.", category: "Developer & Security", href: "/nishaichat/pdf-studio", icon: "▤", count: "PDF tools", badge: "PDF" },
  { name: "Nish Discord Tools", shortName: "Discord Tools", description: "Build and inspect Discord messages, server plans, IDs, and image assets.", category: "Developer & Security", href: "/nishdiscordtools", icon: "◈", count: `${NISH_DISCORD_TOOLS.length} tools`, badge: "Browser" },
  { name: "Nish DevTools", shortName: "DevTools", description: "A large library of utilities for code, text, media, files, and everyday tasks.", category: "Developer & Security", href: "/nishdevtools", icon: "⌘", count: `${NISH_DEVTOOLS_TOOL_COUNT}+ tools`, badge: "Browser" },
  { name: "Nish Cloud Phone", shortName: "Cloud Phone", description: "The browser-based Android session is locked to administrator accounts.", category: "Gaming", href: "/cloudphone", icon: "☁", count: "Admin only", badge: "Locked", locked: true, searchTerms: "locked administrator-only access restricted" },
  { name: "Nish Chat", shortName: "Nish Chat", description: "Community messaging is locked to administrator accounts.", category: "AI & Creators", href: "/chat", icon: "✦", count: "Admin only", badge: "Locked", locked: true, searchTerms: "locked administrator-only access restricted" },
]);

export const DIRECTORY_ITEMS = Object.freeze([
  ...EXISTING_PRODUCTIONS.map(item => Object.freeze({ ...item, suiteSlug: "" })),
  ...PRODUCTION_SUITES.map(suite => Object.freeze({ name: suite.title, shortName: suite.shortTitle, description: suite.description, category: suite.category, href: getProductionPath(suite.slug), icon: suite.icon, count: `${suite.tools.length} tools`, badge: "Browser UI", suiteSlug: suite.slug, searchTerms: suite.tools.map(tool => `${tool.title} ${tool.shortTitle} ${tool.slug} ${tool.description} ${tool.keywords.join(" ")}`).join(" ") })),
]);

export function getProductionsDirectorySeo() {
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${HOME_PRODUCTIONS_PATH}`;
  return {
    title: "All Nish Productions | Browser Tools, Gaming, AI & Creator Suites",
    description: "Browse every Nish Productions suite and browser tool in one directory. Nish Cloud Phone and Nish Chat require administrator access; Nish AI Chat and browser utilities remain available.",
    keywords: ["Nish Productions directory", "browser tools", "Roblox developer tools", "Minecraft tools", "AI creator tools", ...PRODUCTION_DIRECTORY_SEARCH_INTENT_KEYWORDS],
    canonical,
    siteName: "Nish Productions",
    jsonLd: { "@context": "https://schema.org", "@graph": [
      { "@type": "CollectionPage", name: "All Nish Productions", description: "A searchable directory of browser utilities, product suites, and account-backed Nish apps.", url: canonical },
      { "@type": "ItemList", name: "Nish Productions", numberOfItems: DIRECTORY_ITEMS.length, itemListElement: DIRECTORY_ITEMS.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, url: `${NISH_DEVTOOLS_SITE_ORIGIN}${item.href}` })) },
      { "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Do browser tools require a Nish account?", acceptedAnswer: { "@type": "Answer", text: "Many listed utilities work in a browser without an account. Product cards identify account-backed apps and restricted products." } }, { "@type": "Question", name: "Do tools send data to external services?", acceptedAnswer: { "@type": "Answer", text: "It depends on the tool. Local utilities process inputs in the browser; API and webhook tools can send direct requests to a destination you choose, and media previews can load from their source. Account-backed Nish apps use their own service flows. Open a tool's data-flow note before entering sensitive information." } }, { "@type": "Question", name: "How do I find a production?", acceptedAnswer: { "@type": "Answer", text: "Use the live search field or choose a category filter, then open a suite card to launch its tools." } }] },
    ] },
  };
}
