import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const PRODUCTIONS_MORE_BASE_PATH = "/home/productions/more";
export const PRODUCTIONS_MORE_HUB_PATH = `${PRODUCTIONS_MORE_BASE_PATH}/all`;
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

export function getProductionsMoreSeo(pathname) {
  const tool = getProductionsMoreToolByPath(pathname);
  if (!tool) return null;
  const canonical = `${NISH_DEVTOOLS_SITE_ORIGIN}${tool.path}`;
  const breadcrumb = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Nish Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home` },
      { "@type": "ListItem", position: 2, name: "All Productions", item: `${NISH_DEVTOOLS_SITE_ORIGIN}/home/productions` },
      { "@type": "ListItem", position: 3, name: tool.shortTitle, item: canonical },
    ],
  };
  const application = {
    "@type": "SoftwareApplication",
    name: tool.title,
    description: tool.description,
    url: canonical,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any modern web browser",
    browserRequirements: "JavaScript enabled",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
  const howTo = { "@type": "HowTo", name: `How to use ${tool.shortTitle}`, step: tool.guide.map((text, index) => ({ "@type": "HowToStep", position: index + 1, text })) };
  const faq = { "@type": "FAQPage", mainEntity: tool.faqs.map(([question, answer]) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })) };
  return Object.freeze({
    title: `${tool.title} | Nish Productions`,
    description: tool.description,
    canonical,
    siteName: "Nish Productions",
    keywords: tool.keywords,
    jsonLd: { "@context": "https://schema.org", "@graph": [application, breadcrumb, howTo, faq] },
    tool,
    faqs: tool.faqs,
    guide: tool.guide,
  });
}
