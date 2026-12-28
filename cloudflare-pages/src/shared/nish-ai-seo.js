import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const NISH_AI_CHAT_PATH = "/nishaichat";
export const NISH_AI_PDF_STUDIO_PATH = "/nishaichat/pdf-studio";

function buildApplicationMetadata({ path, name, title, description, keywords, category }) {
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${path}`;
  return Object.freeze({
    title,
    description,
    keywords: Object.freeze(keywords),
    canonical,
    siteName: "Nish Productions",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [{
        "@type": "WebApplication",
        name,
        description,
        url: canonical,
        applicationCategory: category,
        operatingSystem: "Any",
        isAccessibleForFree: true,
      }],
    },
  });
}

export const NISH_AI_CHAT_META = buildApplicationMetadata({
  path: NISH_AI_CHAT_PATH,
  name: "Nish AI Chat",
  title: "Nish AI Chat | Nish Productions",
  description: "Use Nish AI Chat for conversational help, public-web research, browser-based tools, and file workspace tasks in one Nish Productions app.",
  keywords: ["Nish AI Chat", "AI assistant", "web research", "browser tools", "AI workspace"],
  category: "ProductivityApplication",
});

export const NISH_AI_PDF_STUDIO_META = buildApplicationMetadata({
  path: NISH_AI_PDF_STUDIO_PATH,
  name: "Nish AI PDF Studio",
  title: "Nish AI PDF Studio | Nish Productions",
  description: "Review, organize, edit, and export PDF files in your browser, with optional Nish AI assistance for document workflows.",
  keywords: ["Nish PDF Studio", "PDF editor", "PDF page organizer", "browser PDF tools", "AI PDF workspace"],
  category: "UtilitiesApplication",
});
