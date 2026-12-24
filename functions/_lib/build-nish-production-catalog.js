import { DIRECTORY_ITEMS, EXISTING_PRODUCTIONS } from "../../cloudflare-pages/src/shared/productionsDirectoryData.js";
import { PRODUCTIONS_MORE_CATALOG_ITEMS } from "../../cloudflare-pages/src/shared/productionsExpansionCatalog.js";
import { PRODUCTION_SUITES } from "../../cloudflare-pages/src/shared/productionsRegistry.ts";

export function buildNishProductionCatalog() {
  const directory = DIRECTORY_ITEMS.map(item => ({
    name: item.name,
    shortName: item.shortName,
    description: item.description,
    category: item.category,
    path: item.href,
    count: item.count,
    badge: item.badge,
    locked: item.locked === true,
    suiteSlug: item.suiteSlug || "",
    searchTerms: item.searchTerms || "",
  }));
  const suites = PRODUCTION_SUITES.map(suite => ({
    slug: suite.slug,
    name: suite.title,
    shortName: suite.shortTitle,
    description: suite.description,
    category: suite.category,
    path: `/${suite.slug}`,
    tools: suite.tools.map(tool => ({
      slug: tool.slug,
      name: tool.title,
      shortName: tool.shortTitle,
      description: tool.description,
      kind: tool.kind,
      keywords: [...tool.keywords],
      path: `/${suite.slug}/${tool.slug}`,
      clientOnly: tool.clientOnly === true,
    })),
  }));
  const catalog = PRODUCTIONS_MORE_CATALOG_ITEMS.map(item => {
    const pathParts = item.path.split("/").filter(Boolean);
    return {
      name: item.title,
      shortName: item.shortTitle,
      description: item.description,
      category: item.category,
      path: item.path,
      kind: item.kind,
      keywords: [...item.keywords],
      suite: pathParts.length > 1 ? pathParts[0] : "",
      isNew: item.isNew === true,
      clientOnly: item.kind !== "Production suite",
    };
  });
  const byKind = kind => catalog.filter(item => item.kind === kind).length;
  return {
    generatedFrom: "cloudflare-pages/src/shared/productionsDirectoryData.js, productionsExpansionCatalog.js, productionsRegistry.ts",
    counts: {
      directoryEntries: directory.length,
      standaloneProductions: EXISTING_PRODUCTIONS.length,
      productionSuites: suites.length,
      suiteTools: suites.reduce((total, suite) => total + suite.tools.length, 0),
      existingBrowserUtilities: byKind("Browser utility"),
      newBrowserTools: byKind("New browser tool"),
      moreCatalogEntries: catalog.length,
    },
    directory,
    suites,
    catalog,
  };
}
