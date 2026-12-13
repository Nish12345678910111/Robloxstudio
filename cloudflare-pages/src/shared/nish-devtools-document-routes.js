const DEVTOOLS_ROOT = "/nishdevtools";
const DOCUMENT_ROUTE_NAMES = new Set(["tool-documents", "tool documents"]);

export function parseNishToolDocumentRoute(pathname) {
  const segments = String(pathname || "").split("/").filter(Boolean);
  if (segments.length < 2 || segments.length > 3 || segments[0] !== DEVTOOLS_ROOT.slice(1)) return null;
  let routeName;
  let slug = "";
  try {
    routeName = decodeURIComponent(segments[1]).toLowerCase();
    if (segments[2]) slug = decodeURIComponent(segments[2]);
  } catch {
    return null;
  }
  if (!DOCUMENT_ROUTE_NAMES.has(routeName)) return null;
  return Object.freeze({ slug, isIndex: !slug, canonicalBase: `${DEVTOOLS_ROOT}/tool-documents` });
}
