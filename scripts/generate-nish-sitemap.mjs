import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { renderNishSitemapXml } from "../cloudflare-pages/src/shared/nish-devtools-sitemap.js";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sitemapPath = path.join(repositoryRoot, "cloudflare-pages", "public", "sitemap.xml");
await writeFile(sitemapPath, renderNishSitemapXml({ lastmod: process.env.SITEMAP_LASTMOD || new Date() }), "utf8");
console.log(`Wrote ${sitemapPath}`);
