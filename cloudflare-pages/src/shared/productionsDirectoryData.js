import { NISH_DEVTOOLS_SITE_ORIGIN, NISH_DEVTOOLS_TOOL_COUNT } from "./nish-devtools-seo.js";
import { NISH_DISCORD_TOOLS } from "./nish-discord-tools-seo.js";
import { getProductionPath, HOME_PRODUCTIONS_PATH, PRODUCTION_SUITES } from "./productionsRegistry.ts";

export const EXISTING_PRODUCTIONS = Object.freeze([
  { name: "Nish AI Chat", shortName: "AI Chat", description: "Chat, search, and create with AI in a connected workspace.", category: "AI & Creators", href: "/nishaichat", icon: "✧", count: "AI workspace", badge: "AI" },
  { name: "Nish PDF Studio", shortName: "PDF Studio", description: "Work with PDF files in a browser-first document workspace.", category: "Developer & Security", href: "/nishaichat/pdf-studio", icon: "▤", count: "PDF tools", badge: "PDF" },
  { name: "Nish Discord Tools", shortName: "Discord Tools", description: "Build and inspect Discord messages, server plans, IDs, and image assets.", category: "Developer & Security", href: "/nishdiscordtools", icon: "◈", count: `${NISH_DISCORD_TOOLS.length} tools`, badge: "Browser" },
  { name: "Nish DevTools", shortName: "DevTools", description: "A large library of utilities for code, text, media, files, and everyday tasks.", category: "Developer & Security", href: "/nishdevtools", icon: "⌘", count: `${NISH_DEVTOOLS_TOOL_COUNT}+ tools`, badge: "Browser" },
  { name: "Nish Cloud Phone", shortName: "Cloud Phone", description: "Open and manage your browser-based Android session.", category: "Gaming", href: "/cloudphone", icon: "☁", count: "Cloud app", badge: "App" },
  { name: "Nish Chat", shortName: "Nish Chat", description: "Connect with the Nish community and manage member conversations.", category: "AI & Creators", href: "/chat", icon: "✦", count: "Community", badge: "App" },
]);

export const DIRECTORY_ITEMS = Object.freeze([
  ...EXISTING_PRODUCTIONS.map(item => Object.freeze({ ...item, suiteSlug: "" })),
  ...PRODUCTION_SUITES.map(suite => Object.freeze({ name: suite.title, shortName: suite.shortTitle, description: suite.description, category: suite.category, href: getProductionPath(suite.slug), icon: suite.icon, count: `${suite.tools.length} tools`, badge: "100% Browser", suiteSlug: suite.slug, searchTerms: suite.tools.map(tool => `${tool.title} ${tool.shortTitle} ${tool.slug} ${tool.description} ${tool.keywords.join(" ")}`).join(" ") })),
]);

export function getProductionsDirectorySeo() {
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${HOME_PRODUCTIONS_PATH}`;
  return {
    title: "All Nish Productions | Browser Tools, Gaming, AI & Creator Suites",
    description: "Browse Nish Productions by category. Launch AI, PDF, Discord, DevTools, Roblox, Minecraft, creator, security, web, and study suites from one directory.",
    keywords: ["Nish Productions directory", "browser tools", "Roblox developer tools", "Minecraft tools", "AI creator tools"],
    canonical,
    siteName: "Nish Productions",
    jsonLd: { "@context": "https://schema.org", "@graph": [
      { "@type": "CollectionPage", name: "All Nish Productions", description: "A searchable directory of browser-based Nish product suites.", url: canonical },
      { "@type": "ItemList", name: "Nish Productions", numberOfItems: DIRECTORY_ITEMS.length, itemListElement: DIRECTORY_ITEMS.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, url: `${NISH_DEVTOOLS_SITE_ORIGIN}${item.href}` })) },
      { "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Do browser tools require a Nish account?", acceptedAnswer: { "@type": "Answer", text: "Most listed utilities work directly in your browser. Product cards note where an account-based app is needed." } }, { "@type": "Question", name: "How do I find a production?", acceptedAnswer: { "@type": "Answer", text: "Use the live search field or choose a category filter, then open a suite card to launch its tools." } }] },
    ] },
  };
}
