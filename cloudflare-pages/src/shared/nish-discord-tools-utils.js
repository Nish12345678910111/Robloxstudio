export function safePageUrl(value) {
  let url;
  try { url = new URL(String(value || "").trim()); }
  catch { throw new Error("Enter a valid public HTTPS page URL."); }

  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Use a public HTTPS URL without credentials or a custom port.");
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const isIPv4Literal = /^\d+(?:\.\d+){3}$/.test(host);
  if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".localhost")
    || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":") || isIPv4Literal) {
    throw new Error("Local, private, and IP-literal hosts are not inspected.");
  }

  url.hash = "";
  return url;
}

function findTags(source, tagName) {
  const tags = [];
  const startPattern = new RegExp(`<${tagName}(?=[\\s/>])`, "gi");
  let match;
  while ((match = startPattern.exec(source))) {
    const start = match.index;
    let quote = "";
    let end = startPattern.lastIndex;
    for (; end < source.length; end++) {
      const character = source[end];
      if (quote) {
        if (character === quote) quote = "";
      } else if (character === "\"" || character === "'") quote = character;
      else if (character === ">") { end++; break; }
    }
    tags.push(source.slice(start, end));
    startPattern.lastIndex = Math.max(end, startPattern.lastIndex);
  }
  return tags;
}

function attribute(tag, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = tag.match(pattern);
  return decodeHtmlEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
}

function decodeHtmlEntities(value) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
  return String(value || "").replace(/&(#x[\da-f]{1,8}|#\d{1,8}|[a-z][a-z0-9]+);/gi, (entity, code) => {
    if (code[0] !== "#") return named[code.toLowerCase()] ?? entity;
    const hexadecimal = code[1]?.toLowerCase() === "x";
    const numeric = Number.parseInt(code.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
    if (!Number.isInteger(numeric) || numeric < 0 || numeric > 0x10ffff || numeric >= 0xd800 && numeric <= 0xdfff) return "\uFFFD";
    return String.fromCodePoint(numeric);
  });
}

function safePreviewUrl(value, baseUrl = "") {
  try {
    const candidate = baseUrl ? new URL(String(value || ""), baseUrl).href : String(value || "");
    return safePageUrl(candidate).href;
  } catch { return ""; }
}

export function readOgMetadata(source, fallbackUrl = "") {
  const text = String(source || "");
  if (text.length > 1_000_000) throw new Error("HTML is limited to 1,000,000 characters.");

  // Extract only metadata/title/link text instead of parsing a pasted page into
  // a DOM, which can start resource loads for images, frames, or stylesheets.
  const inertSource = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const metaTags = findTags(inertSource, "meta");
  const linkTags = findTags(inertSource, "link");
  const meta = (property, name = property) => {
    for (const tag of metaTags) {
      if (attribute(tag, "property").toLowerCase() === property.toLowerCase()) return attribute(tag, "content");
    }
    for (const tag of metaTags) {
      if (attribute(tag, "name").toLowerCase() === name.toLowerCase()) return attribute(tag, "content");
    }
    return "";
  };

  const titleSource = inertSource.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || "";
  const title = decodeHtmlEntities(titleSource.replace(/<[^>]*>/g, " ")).trim();
  const canonicalHref = linkTags.find(tag => attribute(tag, "rel").toLowerCase().split(/\s+/).includes("canonical"))
    ? attribute(linkTags.find(tag => attribute(tag, "rel").toLowerCase().split(/\s+/).includes("canonical")), "href")
    : "";
  let pageUrl = String(fallbackUrl || canonicalHref || "https://example.com").trim();
  try { pageUrl = safePageUrl(new URL(pageUrl, "https://example.com").href).href; }
  catch { pageUrl = "https://example.com"; }

  const image = safePreviewUrl(meta("og:image", "twitter:image"), pageUrl);
  return {
    title: meta("og:title") || title,
    description: meta("og:description", "description") || meta("twitter:description"),
    siteName: meta("og:site_name") || new URL(pageUrl).hostname,
    image,
    url: pageUrl,
    type: meta("og:type") || "website",
    card: meta("twitter:card") || (image ? "summary_large_image" : "summary"),
  };
}

function escapeAttribute(value) {
  return String(value || "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function metadataTags(meta) {
  const fields = [
    ["property", "og:title", meta.title], ["property", "og:description", meta.description],
    ["property", "og:type", meta.type || "website"], ["property", "og:url", meta.url],
    ["property", "og:image", meta.image], ["property", "og:site_name", meta.siteName],
    ["name", "twitter:card", meta.card],
  ].filter(([, , value]) => String(value || "").trim());
  return fields.map(([attributeName, name, content]) => `<meta ${attributeName}="${name}" content="${escapeAttribute(content)}">`).join("\n");
}
