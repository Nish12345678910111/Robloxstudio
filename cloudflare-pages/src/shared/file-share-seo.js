import { NISH_DEVTOOLS_SITE_ORIGIN } from "./nish-devtools-seo.js";

export const FILE_SHARE_PAGE_PATH = "/nish1/file-share/";
export const FILE_SHARE_PAGE_META = Object.freeze({
  title: "File Share — Private File Links | Nish Productions",
  description: "Upload private files to your chosen storage server and create password-protected links that expire after 30 days.",
  keywords: Object.freeze(["private file share", "password-protected file link", "temporary file link", "Nish File Share"]),
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${FILE_SHARE_PAGE_PATH}`,
  siteName: "Nish Productions",
});

export const FILE_SHARE_PUBLIC_META = Object.freeze({
  title: "Shared file | Nish Productions",
  description: "Open a file shared with a private, expiring link.",
  canonical: `${NISH_DEVTOOLS_SITE_ORIGIN}${FILE_SHARE_PAGE_PATH}`,
  siteName: "Nish Productions",
});
