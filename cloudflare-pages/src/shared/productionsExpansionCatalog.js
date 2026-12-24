import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";
import { BROWSER_TOOL_ROUTES } from "./browser-tools-catalog.js";
import { getProductionPath, PRODUCTION_SUITES } from "./productionsRegistry.ts";

export const PRODUCTIONS_MORE_BASE_PATH = "/home/productions/more";
export const PRODUCTIONS_MORE_HUB_PATH = `${PRODUCTIONS_MORE_BASE_PATH}/all`;
export const PRODUCTIONS_MORE_CATEGORIES = Object.freeze([
  "All",
  "PDF & Files",
  "Media & Design",
  "Developer",
  "Productivity",
  "Roblox & Discord",
]);

const makeExpansionTool = (slug, title, category, description, keywords, guide, faqs) => Object.freeze({
  slug,
  path: `/${slug}`,
  title,
  shortTitle: title,
  category,
  description,
  keywords: Object.freeze([title, slug.replaceAll("-", " "), ...keywords]),
  guide: Object.freeze(guide),
  faqs: Object.freeze(faqs.map(pair => Object.freeze(pair))),
  clientOnly: true,
});

export const PRODUCTIONS_MORE_TOOLS = Object.freeze([
  makeExpansionTool("pdf-tools", "PDF Merger, Reorderer & Splitter", "PDF & Files", "Merge local PDFs, change their order, remove files, or extract selected pages without uploading documents.", ["combine PDF", "rearrange pages", "split PDF", "extract pages"], [
    "Select one or more PDF files from this device; the files are read only in this browser tab.",
    "Move files up or down, remove unwanted files, then merge them. For a split, choose one PDF and enter pages such as 1-3,5.",
    "Download the newly generated PDF. Your source files are not uploaded or changed.",
  ], [
    ["Are my PDFs uploaded?", "No. PDF bytes are read and processed locally with a browser-loaded PDF library. No Nish API, proxy, or database is used."],
    ["Can I reorder and extract pages?", "Yes. Reorder or remove whole files before merging, or enter page numbers and ranges to extract from one selected PDF."],
  ]),
  makeExpansionTool("watermark-studio", "Image & Text Watermark Studio", "Media & Design", "Add a text, logo, or image watermark with adjustable opacity, rotation, and tiling, then export a PNG locally.", ["logo watermark", "image watermark", "canvas", "PNG export"], [
    "Choose a source image and optionally a logo image, then enter watermark text if you want both.",
    "Adjust the opacity, rotation, tile option, and text color. The preview and rendering stay on your device.",
    "Export the composited image as a PNG file.",
  ], [
    ["Does the watermark service store my image?", "No. Both source and logo images are decoded and composited in a local canvas. Nothing is sent to a server."],
    ["Can I combine a logo and text?", "Yes. The canvas can draw both the selected logo and your text, with the same opacity, rotation, and tile settings."],
  ]),
  makeExpansionTool("favicon-pack", "Favicon & App Icon Pack Builder", "Media & Design", "Turn a local image into an ICO, 16–512 px icons, an Apple touch icon, and a web manifest in one ZIP.", ["favicon generator", "ICO", "web manifest", "PWA icons", "ZIP"], [
    "Choose a square logo or image from this device. It is resized locally for the icon formats.",
    "Enter the site name and short name that should appear in the web manifest.",
    "Download a ZIP containing favicon.ico, PNG sizes, and site.webmanifest.",
  ], [
    ["What files are included?", "The ZIP contains favicon.ico, 16×16 and 32×32 PNGs, a 180×180 Apple touch icon, 192×192 and 512×512 app icons, and site.webmanifest."],
    ["Is ICO generation server-side?", "No. PNG images and the ICO directory are assembled locally, then packed into a ZIP in your browser."],
  ]),
  makeExpansionTool("device-info", "Device & Browser Information Inspector", "Developer", "Inspect screen and viewport size, pixel ratio, color depth, connection status, browser capabilities, and responsive breakpoints.", ["screen size", "viewport", "DPR", "browser capabilities", "breakpoint"], [
    "Open the inspector in the browser you want to check.",
    "Review the live display metrics, online state, available browser APIs, and current responsive breakpoint.",
    "Resize the window or rotate the device to see the measurements update. Values are shown only on this page.",
  ], [
    ["Does the inspector fingerprint or report my device?", "No. It reads browser-provided display and capability values for this page only. It does not send or save them."],
    ["Why can a capability be unavailable?", "Browser version, operating system, secure-context requirements, and permission choices can change which APIs are exposed."],
  ]),
  makeExpansionTool("typing-test", "Typing Speed & Accuracy Test", "Productivity", "Measure WPM, CPM, and typing accuracy in a 15, 30, or 60 second test using JavaScript, Luau, and Python snippets.", ["typing speed", "WPM", "CPM", "typing accuracy", "coding test"], [
    "Choose a 15, 30, or 60 second test and select a JavaScript, Luau, or Python practice snippet.",
    "Start typing in the text box. The clock begins with your first keystroke; correct characters and accuracy update as you type.",
    "Review WPM, CPM, and accuracy when time expires, then reset to try another snippet.",
  ], [
    ["How are WPM and CPM calculated?", "CPM uses correctly matched characters per minute; WPM is correct characters divided by five, per minute. Accuracy compares typed characters with the snippet."],
    ["Is the typed text saved?", "No. The test is held in page memory only and is not uploaded or stored in localStorage."],
  ]),
  makeExpansionTool("sketchpad", "Browser Sketchpad & Drawing Canvas", "Media & Design", "Draw with a pen, highlighter, or eraser; choose colors, undo or redo, toggle a grid, and export a PNG.", ["drawing canvas", "paint", "whiteboard", "undo", "PNG"], [
    "Choose Pen, Highlighter, or Eraser and set a color for drawing.",
    "Draw with a mouse, touch screen, or stylus. Use Undo or Redo to review recent strokes, and toggle the optional grid.",
    "Export the current canvas as a PNG image saved directly by this browser.",
  ], [
    ["Are sketches uploaded or saved automatically?", "No. Drawing data stays in the current canvas in memory. Export creates a local PNG download."],
    ["Does the grid appear in the exported PNG?", "Yes. If the grid is enabled, it is composited into the exported image."],
  ]),
  makeExpansionTool("screen-recorder", "Browser Screen Recorder", "Media & Design", "Record a chosen screen or window as WebM, optionally include microphone audio, and save the recording locally.", ["screen capture", "record screen", "WebM", "microphone"], [
    "Choose whether to include microphone audio, then select Start recording.",
    "Use the browser's screen-sharing picker to choose a display, window, or tab. Stop sharing or press Stop recording when finished.",
    "Save the resulting WebM file locally. The recording is never sent to a Nish server.",
  ], [
    ["What can be recorded?", "The browser's screen-sharing picker determines whether a display, application window, or browser tab can be recorded."],
    ["Is microphone audio required?", "No. Microphone audio is optional and requested only after you start a recording with the microphone option enabled."],
  ]),
  makeExpansionTool("code-shot", "Code Screenshot & Share Card Maker", "Media & Design", "Create a polished, syntax-safe code card from pasted text and export it as a PNG without executing the code.", ["code screenshot", "code card", "source preview", "PNG export"], [
    "Paste code as text and choose a language label, card title, and theme.",
    "Review the card preview. Source is rendered as plain text and is never executed.",
    "Export the styled code card as a PNG file on this device.",
  ], [
    ["Does the code card execute or upload my code?", "No. Code is displayed as escaped text in the page and drawn as text into a local canvas. It is neither executed nor uploaded."],
    ["Can I choose the language?", "Yes. The language label is included in the code-card header. The card intentionally uses safe plain-text rendering rather than running syntax code."],
  ]),
  makeExpansionTool("habit-tracker", "Offline Habit Tracker & Streaks", "Productivity", "Track daily habits and streaks offline in localStorage, with a portable JSON backup and restore workflow.", ["daily habits", "streak tracker", "offline", "JSON backup"], [
    "Add a habit with a short name. Habit names and completion dates are stored only in this browser's localStorage.",
    "Mark a habit complete for today and review its current streak and recent completion history.",
    "Download a JSON backup or restore a previously exported backup file when changing browsers.",
  ], [
    ["Where are my habits stored?", "Habit names and completion dates are kept in this browser's localStorage. Clearing site data removes them; export a backup first if you need a copy."],
    ["Does the tracker sync between devices?", "No. It works offline in the current browser. Use the JSON backup and restore controls to move your data manually."],
  ]),
  makeExpansionTool("scratchpad", "Autosaving Scratchpad & Markdown Notes", "Productivity", "Keep multiple autosaved notes in localStorage, preview Markdown safely, and download notes as plain text or Markdown.", ["multi-tab notes", "Markdown preview", "offline notes", "TXT", "MD"], [
    "Create a note tab, choose a title, and type in the editor. Notes autosave to this browser's localStorage.",
    "Switch between note tabs and use the Markdown preview to check headings, lists, emphasis, links, and code.",
    "Download the current note as TXT or MD. External Markdown links are shown only for valid HTTP or HTTPS URLs.",
  ], [
    ["Is Markdown rendered as HTML?", "No. Markdown is parsed into safe React text and elements. Raw HTML is shown as text, and links must use HTTP or HTTPS."],
    ["Are notes synced or backed up online?", "No. Notes remain in localStorage for this browser profile. Download TXT or MD files to create your own offline backup."],
  ]),
  makeExpansionTool("sound-tester", "Web Audio Sound & Tone Tester", "Media & Design", "Preview oscillator tones and sound effects in the browser, then export a matching mono WAV file locally.", ["Web Audio", "tone generator", "sound effect", "WAV export"], [
    "Choose a waveform, frequency, duration, and volume.",
    "Press Play tone to audition a short sound. Playback is started only by your click and uses the Web Audio API.",
    "Use Export WAV to create a matching PCM sound file locally.",
  ], [
    ["Does sound playback start automatically?", "No. A sound is generated only after you press Play tone, in accordance with browser autoplay rules."],
    ["Does WAV export use an upload or a server?", "No. The mono PCM WAV is synthesized from local oscillator settings and downloaded by this browser."],
  ]),
  makeExpansionTool("text-encryptor", "Local AES-GCM Text Encryptor", "Developer", "Encrypt and decrypt text in this browser with a passphrase-derived AES-GCM key; plaintext and passphrases are never uploaded.", ["AES-GCM", "PBKDF2", "Web Crypto", "offline encryption"], [
    "Enter the text and a strong passphrase. For decryption, paste a compatible envelope and enter the same passphrase.",
    "Select Encrypt or Decrypt. The browser uses Web Crypto AES-GCM with a random salt and nonce for encryption.",
    "Copy or save the resulting text yourself. The passphrase and plaintext stay in this page's memory.",
  ], [
    ["Does the tool store my passphrase or plaintext?", "No. Both stay in page memory and are not logged, uploaded, or stored in browser storage."],
    ["Is the encrypted output compatible with OpenPGP?", "No. The tool uses a versioned local AES-GCM envelope with PBKDF2 and Web Crypto; it is not an OpenPGP format."],
  ]),
]);

export const PRODUCTIONS_MORE_ROUTE_PATHS = Object.freeze(PRODUCTIONS_MORE_TOOLS.map(tool => tool.path));
export const PRODUCTIONS_MORE_TOOL_BY_PATH = new Map(PRODUCTIONS_MORE_TOOLS.map(tool => [tool.path, tool]));

export function getProductionsMoreToolByPath(pathname) {
  const normalized = `/${String(pathname || "").split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, "").toLowerCase()}`;
  return PRODUCTIONS_MORE_TOOL_BY_PATH.get(normalized) || null;
}

export function getProductionsMoreSeo(pathname = PRODUCTIONS_MORE_HUB_PATH) {
  const tool = getProductionsMoreToolByPath(pathname);
  const canonicalPath = tool?.path || PRODUCTIONS_MORE_HUB_PATH;
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${canonicalPath}`;
  const title = tool ? `${tool.title} | Nish Productions` : "More Productions | Browser Tools & Studios | Nish Productions";
  const description = tool?.description || "Search production suites and browser utilities plus 12 new local tools for PDFs, media, design, developers, productivity, Roblox, and Discord.";
  const keywords = tool?.keywords || ["More Productions", "browser tools", "client-side utilities", "Nish Productions", "local browser tools"];
  const faqItems = tool?.faqs || [
    ["What is More Productions?", "A searchable catalog of Nish browser utilities and production suites. Most tools process text or files locally, while optional external requests, remote previews, and prompt handoffs are explained on the relevant workspace page."],
    ["Do the new utilities upload files or text?", "The new PDF, media, drawing, and text utilities process their selected inputs in this browser and do not upload them to a Nish data-processing endpoint. Other suites in this catalog can offer direct requests to external endpoints or explicit handoffs; review each workspace's data-flow note."],
  ];
  const howToSteps = tool?.guide || [
    "Search the catalog or choose one of the six categories to narrow the list.",
    "Sort results alphabetically, by newest additions, or by category.",
    "Open a production suite, existing utility, or new browser-only tool from its card.",
  ];
  const breadcrumb = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
      { "@type": "ListItem", position: 2, name: "All Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home/productions` },
      { "@type": "ListItem", position: 3, name: "More Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}${PRODUCTIONS_MORE_HUB_PATH}` },
      ...(tool ? [{ "@type": "ListItem", position: 4, name: tool.shortTitle, item: canonical }] : []),
    ],
  };
  const application = tool
    ? { "@type": "SoftwareApplication", name: tool.title, description, url: canonical, applicationCategory: "UtilitiesApplication", operatingSystem: "Any modern web browser", browserRequirements: "JavaScript enabled", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } }
    : {
      "@type": "CollectionPage",
      name: title,
      description,
      url: canonical,
      mainEntity: {
        "@type": "ItemList",
        name: "More Productions browser tools and suites",
        numberOfItems: PRODUCTIONS_MORE_CATALOG_ITEMS.length,
        itemListElement: PRODUCTIONS_MORE_CATALOG_ITEMS.map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: item.title,
          url: `${NISH_DEVTOOLS_SITE_ORIGIN}${item.path}`,
        })),
      },
    };
  const howTo = { "@type": "HowTo", name: tool ? `How to use ${tool.shortTitle}` : "How to browse More Productions", step: howToSteps.map((text, index) => ({ "@type": "HowToStep", position: index + 1, text })) };
  const faq = { "@type": "FAQPage", mainEntity: faqItems.map(([question, answer]) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })) };
  return Object.freeze({
    title,
    description,
    canonical,
    siteName: "Nish Productions",
    keywords,
    jsonLd: { "@context": "https://schema.org", "@graph": [application, breadcrumb, howTo, faq] },
    tool,
    faqs: faqItems,
    guide: howToSteps,
  });
}

const SUITE_CATEGORIES = Object.freeze({
  bloxforge: "Roblox & Discord",
  "minecraft-tools": "Roblox & Discord",
  "ai-prompts": "Productivity",
  "creator-tools": "Media & Design",
  "security-tools": "Developer",
  "webcraft-tools": "Developer",
  "studylab-tools": "Productivity",
});

const suiteItems = PRODUCTION_SUITES.map(suite => Object.freeze({
  key: `suite:${suite.slug}`,
  path: getProductionPath(suite.slug),
  title: suite.title,
  shortTitle: suite.shortTitle,
  description: suite.description,
  category: SUITE_CATEGORIES[suite.slug] || "Productivity",
  icon: suite.icon,
  kind: "Production suite",
  keywords: Object.freeze([suite.category, suite.shortTitle, suite.slug, "existing production", ...suite.tools.map(tool => tool.shortTitle)]),
  isNew: false,
  newestRank: 0,
}));

const existingToolItems = PRODUCTION_SUITES.flatMap(suite => suite.tools.map(tool => Object.freeze({
  key: `production:${suite.slug}/${tool.slug}`,
  path: getProductionPath(suite.slug, tool.slug),
  title: tool.title,
  shortTitle: tool.shortTitle,
  description: tool.description,
  category: SUITE_CATEGORIES[suite.slug] || "Productivity",
  icon: suite.icon,
  kind: `${suite.shortTitle} tool`,
  keywords: Object.freeze([...tool.keywords, suite.shortTitle, suite.category]),
  isNew: false,
  newestRank: 0,
})));

const ROBLOX_AND_DISCORD_BROWSER_TOOLS = new Set(["luau-auditor", "easing-studio", "mc-gradient", "roblox-colors"]);

function browserToolCategory(route) {
  if (route.family === "nishdiscordtools") return "Roblox & Discord";
  if (route.category === "Developer Tools") return "Developer";
  if (route.category === "Roblox & Creator") return ROBLOX_AND_DISCORD_BROWSER_TOOLS.has(route.slug) ? "Roblox & Discord" : "Media & Design";
  return "Productivity";
}

const existingBrowserToolItems = BROWSER_TOOL_ROUTES
  .filter(route => route.source.type !== "production")
  .map(route => Object.freeze({
    key: `browser:${route.path}`,
    path: route.path,
    title: route.title,
    shortTitle: route.shortTitle,
    description: route.description,
    category: browserToolCategory(route),
    icon: route.icon,
    kind: "Browser utility",
    keywords: Object.freeze([...route.keywords, route.family, route.category]),
    isNew: false,
    newestRank: 0,
  }));

const expansionItems = PRODUCTIONS_MORE_TOOLS.map((tool, index) => Object.freeze({
  key: `new:${tool.slug}`,
  path: tool.path,
  title: tool.title,
  shortTitle: tool.shortTitle,
  description: tool.description,
  category: tool.category,
  icon: "✦",
  kind: "New browser tool",
  keywords: tool.keywords,
  isNew: true,
  newestRank: PRODUCTIONS_MORE_TOOLS.length - index,
}));

export const PRODUCTIONS_MORE_CATALOG_ITEMS = Object.freeze([...suiteItems, ...existingToolItems, ...existingBrowserToolItems, ...expansionItems]);
