import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const NISH_AI_CHAT_PATH = "/nishaichat";
export const NISH_AI_PDF_STUDIO_PATH = "/nishaichat/pdf-studio";
export const NISH_VERCEL_CONNECTOR_DOCUMENT_PATH = "/nishaichat/vercel/document";
export const NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH = "/nishaichat/google/document";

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

export const NISH_VERCEL_CONNECTOR_DOCUMENT_META = Object.freeze({
  title: "Vercel Connector Documentation | Nish AI Chat",
  description: "Setup guide for connecting a personal Vercel account to Nish AI Chat with encrypted OAuth grants, approval-gated actions, and signed Marketplace webhooks.",
  keywords: ["Nish AI Chat Vercel connector", "Vercel integration setup", "Vercel OAuth documentation", "approval-gated Vercel actions"],
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_VERCEL_CONNECTOR_DOCUMENT_PATH}`,
  siteName: "Nish Productions",
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: "Nish AI Chat Vercel Connector Setup",
    description: "Setup guide for connecting a personal Vercel account to Nish AI Chat with encrypted OAuth grants, approval-gated actions, and signed Marketplace webhooks.",
    url: `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_VERCEL_CONNECTOR_DOCUMENT_PATH}`,
    publisher: { "@type": "Organization", name: "Nish Productions", url: NISH_DEVTOOLS_SITE_ORIGIN },
  },
});

export const NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_META = Object.freeze({
  title: "Google Workspace Connector Setup | Nish AI Chat",
  description: "Configure a per-user, read-only Google Drive, Docs, Sheets, and Slides connector with encrypted server-side OAuth tokens and least-privilege scopes.",
  keywords: ["Nish AI Chat Google Workspace connector", "Google OAuth setup", "Drive Docs Sheets Slides integration", "encrypted Google OAuth tokens"],
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH}`,
  siteName: "Nish Productions",
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: "Nish AI Chat Google Workspace Connector Setup",
    description: "Configure a per-user, read-only Google Drive, Docs, Sheets, and Slides connector with encrypted server-side OAuth tokens and least-privilege scopes.",
    url: `${NISH_DEVTOOLS_SITE_ORIGIN}${NISH_GOOGLE_WORKSPACE_CONNECTOR_DOCUMENT_PATH}`,
    publisher: { "@type": "Organization", name: "Nish Productions", url: NISH_DEVTOOLS_SITE_ORIGIN },
  },
});
