export const TRACKED_ACCOUNT_PRODUCTIONS = Object.freeze([
  Object.freeze({
    slug: "nish1/file-share",
    name: "Nish File Share",
    shortName: "File Share",
    shortTitle: "File Share",
    description: "Upload files to a configured BuzzHeavier or GoFile account and create optional-password links that expire after 30 days. Revoke shares or delete files from the owner workspace.",
    category: "Developer & Security",
    telemetryCategory: "Account App",
    telemetryDescriptor: "File storage & sharing",
    href: "/nish1/file-share/",
    icon: "⇧",
    count: "30-day file links",
    badge: "Account",
    searchTerms: "file share file sharing upload files private file transfer storage password protected expiring link GoFile BuzzHeavier revoke delete 30 days",
  }),
]);

export const TRACKED_ACCOUNT_PRODUCTION_SLUGS = Object.freeze(
  TRACKED_ACCOUNT_PRODUCTIONS.map(production => production.slug),
);
