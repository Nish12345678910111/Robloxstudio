export const AUTO_PINGER_PAGE_PATH = "/nish1/autopinger/bot";
export const AUTO_PINGER_ALIAS_PATH = "/nish1/autopinger";

function normalizedPath(pathname) {
  return `/${String(pathname || "").replace(/^\/+|\/+$/g, "")}`.toLowerCase() || "/";
}

/** Client-side fallback for legacy aliases; the browser keeps search/hash data. */
export function getAutoPingerCanonicalRedirect(pathname, search = "", hash = "") {
  const rawPath = String(pathname || "").toLowerCase();
  const path = normalizedPath(pathname);
  if (path === AUTO_PINGER_ALIAS_PATH || rawPath === `${AUTO_PINGER_PAGE_PATH}/`) {
    return `${AUTO_PINGER_PAGE_PATH}${String(search || "")}${String(hash || "")}`;
  }
  return null;
}
