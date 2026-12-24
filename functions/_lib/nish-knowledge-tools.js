import {
  getNishApiQuickstart,
  getNishChatCapabilities,
  getNishFreeApiCatalog,
  getNishLivePresence,
  getNishMemoryPrivacyGuide,
  getNishProductionDetails,
  getNishPublicApiCatalog,
  listNishSuiteTools,
  nishProductionsOverview,
  searchNishProductionCatalog,
} from "./nish-productions-knowledge.js";

const string = (description, maxLength = 180) => ({ type: "string", description, maxLength });
const integer = (description, minimum, maximum) => ({ type: "integer", description, minimum, maximum });
const functionTool = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required, additionalProperties: false },
  },
});

export const NISH_KNOWLEDGE_TOOL_IDS = Object.freeze([
  "nish_productions_overview",
  "search_nish_production_catalog",
  "get_nish_production_details",
  "list_nish_suite_tools",
  "get_nish_chat_capabilities",
  "get_nish_public_api_catalog",
  "get_nish_api_quickstart",
  "get_nish_free_api_catalog",
  "get_nish_live_presence",
  "get_nish_memory_privacy_guide",
]);

export const NISH_KNOWLEDGE_TOOLS = Object.freeze([
  functionTool("nish_productions_overview", "Return source-grounded Nish Productions product and catalog counts. Counts are from the bundled repository catalog snapshot, not live usage or proof that a route is currently deployed. Use this for a high-level product overview.", {}),
  functionTool("search_nish_production_catalog", "Search the bundled Nish Productions directory and extended catalog by product, suite, browser tool, category, or keyword. Results include the source path and public URL. Catalog results can lag the deployed site and browser-only products are not automatically Telegram AI tools.", {
    query: string("Production, suite, browser-tool, category, or keyword query.", 160),
    limit: integer("Maximum results (default 8; range 1-12).", 1, 12),
  }, ["query"]),
  functionTool("get_nish_production_details", "Look up an exact Nish Productions product, production suite, or catalog tool by name or path. Reports public catalog descriptions and access notes; it does not test whether a live route is currently working.", {
    nameOrPath: string("Exact product, suite, tool name, or public path.", 180),
  }, ["nameOrPath"]),
  functionTool("list_nish_suite_tools", "List a production suite's browser-side tools from the repository catalog, with their public routes and descriptions. These cataloged tools are not the same as server-executed Telegram AI tools.", {
    suiteName: string("Suite name, short name, slug, or path.", 160),
    limit: integer("Maximum suite tools to return (default 30; range 1-30).", 1, 30),
  }, ["suiteName"]),
  functionTool("get_nish_chat_capabilities", "Explain the documented access and persistence differences between Nish AI Chat website, Telegram bot, and stateless API. Group login requires confirmed deletion of its password message; recommend private login because group messages can be seen before deletion.", {}),
  functionTool("get_nish_public_api_catalog", "Return the documented public/service API endpoints and their authentication boundaries. The public live-presence snapshot must be reached through the trusted Nish Productions Pages proxy; never expose or bypass the proxy connection key.", {}),
  functionTool("get_nish_api_quickstart", "Return safe setup and persistence guidance for the Nish AI Chat website, Telegram bot, or stateless backend API. It describes credential names and boundaries but never returns credential values.", {
    mode: { type: "string", enum: ["website", "telegram", "stateless-api"], description: "Which Nish AI Chat deployment or client to describe." },
  }, ["mode"]),
  functionTool("get_nish_free_api_catalog", "List the public keyless data APIs used by selected Nish AI live-data features. This is a code/documentation inventory, not a real-time uptime check; report source timestamps and failures honestly.", {}),
  functionTool("get_nish_live_presence", "Fetch the Nish Productions privacy-preserving public live-presence snapshot through the trusted Pages proxy. Returns counts only if the response is complete and timestamped within 90 seconds; values are active browser sessions and site visit metrics, not unique people or Telegram users. If unavailable, stale, or invalid, the tool fails rather than inventing counts.", {}),
  functionTool("get_nish_memory_privacy_guide", "Explain the documented Telegram user/chat-scoped memory, storage quotas, deletion boundaries, website separation, and stateless API behavior. Never promise unlimited or permanent retention and never save credentials as memory.", {}),
]);

export const NISH_KNOWLEDGE_TOOL_NAMES = new Set(NISH_KNOWLEDGE_TOOL_IDS);

function checkedArgs(name, args, allowed, required = []) {
  if (!NISH_KNOWLEDGE_TOOL_NAMES.has(name)) throw new Error("Unknown Nish knowledge tool.");
  if (args === undefined) args = {};
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be an object.");
  if (Object.keys(args).some(key => !allowed.includes(key))) throw new Error("Unexpected tool argument.");
  if (required.some(key => !Object.hasOwn(args, key))) throw new Error("A required tool argument is missing.");
  return args;
}

export async function executeNishKnowledgeTool(name, args, { fetchImpl = fetch, signal, now = Date.now } = {}) {
  switch (name) {
    case "nish_productions_overview":
      checkedArgs(name, args, []);
      return nishProductionsOverview();
    case "search_nish_production_catalog": {
      const values = checkedArgs(name, args, ["query", "limit"], ["query"]);
      return searchNishProductionCatalog(values.query, values.limit ?? 8);
    }
    case "get_nish_production_details": {
      const values = checkedArgs(name, args, ["nameOrPath"], ["nameOrPath"]);
      return getNishProductionDetails(values.nameOrPath);
    }
    case "list_nish_suite_tools": {
      const values = checkedArgs(name, args, ["suiteName", "limit"], ["suiteName"]);
      return listNishSuiteTools(values.suiteName, values.limit ?? 30);
    }
    case "get_nish_chat_capabilities":
      checkedArgs(name, args, []);
      return getNishChatCapabilities();
    case "get_nish_public_api_catalog":
      checkedArgs(name, args, []);
      return getNishPublicApiCatalog();
    case "get_nish_api_quickstart": {
      const values = checkedArgs(name, args, ["mode"], ["mode"]);
      return getNishApiQuickstart(values.mode);
    }
    case "get_nish_free_api_catalog":
      checkedArgs(name, args, []);
      return getNishFreeApiCatalog();
    case "get_nish_live_presence":
      checkedArgs(name, args, []);
      return getNishLivePresence({ fetchImpl, signal, now });
    case "get_nish_memory_privacy_guide":
      checkedArgs(name, args, []);
      return getNishMemoryPrivacyGuide();
    default:
      throw new Error("Unknown Nish knowledge tool.");
  }
}
