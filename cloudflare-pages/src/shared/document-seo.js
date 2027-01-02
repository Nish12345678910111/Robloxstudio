export function applyDocumentSeo(metadata) {
  if (typeof document === "undefined" || !metadata) return () => {};

  const previousTitle = document.title;
  const previousCanonical = document.head.querySelector('link[rel="canonical"]');
  const oldCanonicalHref = previousCanonical?.href || "";
  const previousJsonLd = document.head.querySelector("script#nish-seo-jsonld[type=\"application/ld+json\"]");
  const oldJsonLdText = previousJsonLd?.textContent || "";
  let jsonLdScript = previousJsonLd;
  let jsonLdCreated = false;
  if (metadata.jsonLd) {
    if (!jsonLdScript) {
      jsonLdScript = document.createElement("script");
      jsonLdScript.id = "nish-seo-jsonld";
      jsonLdScript.type = "application/ld+json";
      document.head.append(jsonLdScript);
      jsonLdCreated = true;
    }
    jsonLdScript.textContent = JSON.stringify(metadata.jsonLd).replaceAll("<", "\\u003c");
  } else if (jsonLdScript) {
    jsonLdScript.remove();
    jsonLdScript = null;
  }
  let canonical = previousCanonical;
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.append(canonical);
  }
  canonical.href = metadata.canonical;

  const changedMeta = [];
  const keywords = Array.isArray(metadata.keywords)
    ? metadata.keywords.filter(keyword => typeof keyword === "string").join(", ")
    : "";
  const tags = [
    ["name", "description", metadata.description],
    ["name", "keywords", keywords],
    ["property", "og:title", metadata.title],
    ["property", "og:description", metadata.description],
    ["property", "og:type", "website"],
    ["property", "og:url", metadata.canonical],
    ["property", "og:site_name", metadata.siteName || "Nish Productions"],
    ["name", "twitter:card", "summary"],
    ["name", "twitter:title", metadata.title],
    ["name", "twitter:description", metadata.description],
  ];
  for (const [attribute, name, content] of tags) {
    const selector = `meta[${attribute}="${name}"]`;
    let element = document.head.querySelector(selector);
    const created = !element;
    if (!element) {
      element = document.createElement("meta");
      element.setAttribute(attribute, name);
      document.head.append(element);
    }
    changedMeta.push({ element, created, content: element.content });
    element.content = content;
  }
  document.title = metadata.title;

  return () => {
    document.title = previousTitle;
    if (previousCanonical) previousCanonical.href = oldCanonicalHref;
    else canonical?.remove();
    if (previousJsonLd) {
      previousJsonLd.textContent = oldJsonLdText;
      if (!previousJsonLd.isConnected) document.head.append(previousJsonLd);
    } else if (jsonLdCreated) jsonLdScript?.remove();
    for (const item of changedMeta.reverse()) {
      if (item.created) item.element.remove();
      else item.element.content = item.content;
    }
  };
}
