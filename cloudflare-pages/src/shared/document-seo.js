export function applyDocumentSeo(metadata) {
  if (typeof document === "undefined" || !metadata) return () => {};

  const previousTitle = document.title;
  const previousCanonical = document.head.querySelector('link[rel="canonical"]');
  const oldCanonicalHref = previousCanonical?.href || "";
  let canonical = previousCanonical;
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.append(canonical);
  }
  canonical.href = metadata.canonical;

  const changedMeta = [];
  const tags = [
    ["name", "description", metadata.description],
    ["name", "keywords", metadata.keywords.join(", ")],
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
    for (const item of changedMeta.reverse()) {
      if (item.created) item.element.remove();
      else item.element.content = item.content;
    }
  };
}
