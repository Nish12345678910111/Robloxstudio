const stringProperty = (description, maxLength = 2_000) => ({ type: "string", description, maxLength });
const browserFunction = (name, description, properties, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

export const AI_CLIENT_TOOL_IDS = Object.freeze([
  "deep_scrape", "bulk_links", "html_sandbox", "python_runner", "js_worker", "image_generate", "qr", "chart",
  "mermaid", "zip", "youtube", "wiki", "weather", "currency", "game_lookup", "tts",
]);
export const AI_CLIENT_TOOL_NAMES = new Set(AI_CLIENT_TOOL_IDS);

export const AI_CLIENT_TOOLS = [
  browserFunction("deep_scrape", "Read a public webpage as clean Markdown with its title, metadata, links, and downloadable Markdown. Use for a specific URL the user asks you to inspect.", {
    url: stringProperty("Public HTTP(S) webpage URL to scrape.", 2_048),
  }, ["url"]),
  browserFunction("bulk_links", "Extract page links, page images, or sitemap entries from a public website.", {
    url: stringProperty("Public HTTP(S) webpage or sitemap URL.", 2_048),
    mode: { type: "string", enum: ["links", "images", "sitemap"] },
  }, ["url"]),
  browserFunction("html_sandbox", "Build and preview a small interactive HTML/CSS/JavaScript component in a sandboxed iframe with network access disabled.", {
    html: stringProperty("HTML markup.", 12_000),
    css: stringProperty("CSS styles.", 12_000),
    javascript: stringProperty("JavaScript for the component.", 12_000),
  }),
  browserFunction("python_runner", "Run a short Python snippet in browser Pyodide WebAssembly. Use only when the user asks you to run Python or when Python execution is materially useful; this is not a general calculator.", {
    code: stringProperty("Python source code, maximum 10,000 characters.", 10_000),
  }, ["code"]),
  browserFunction("js_worker", "Run a short JavaScript snippet inside a network-blocked Web Worker sandbox. Use only when the user asks you to run JavaScript or when execution is materially useful.", {
    code: stringProperty("JavaScript source code, maximum 10,000 characters. Use console.log(...) or return a value.", 10_000),
  }, ["code"]),
  browserFunction("image_generate", "Generate a raster image using the public Pollinations service. The prompt is sent to that service. Use when the user asks for an image.", {
    prompt: stringProperty("Image-generation prompt, 1-600 characters.", 600),
    width: { type: "integer", enum: [512, 768, 1024, 1536] },
    height: { type: "integer", enum: [512, 768, 1024, 1536] },
  }, ["prompt"]),
  browserFunction("qr", "Create downloadable PNG and SVG QR-code files from text or a URL.", {
    text: stringProperty("Text or URL to encode, up to 2,000 characters.", 2_000),
  }, ["text"]),
  browserFunction("chart", "Create an interactive Chart.js bar, line, pie, doughnut, or radar chart with a downloadable PNG snapshot.", {
    title: stringProperty("Optional chart title.", 120),
    chartType: { type: "string", enum: ["bar", "line", "pie", "doughnut", "radar"] },
    chartData: {
      type: "object",
      properties: {
        labels: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 100 },
        datasets: { type: "array", items: { type: "object", properties: { label: { type: "string" }, data: { type: "array", items: { type: "number" }, minItems: 1, maxItems: 100 } }, required: ["data"], additionalProperties: false }, minItems: 1, maxItems: 8 },
      },
      required: ["labels", "datasets"], additionalProperties: false,
    },
  }, ["chartData"]),
  browserFunction("mermaid", "Render a Mermaid diagram definition into a downloadable SVG.", {
    definition: stringProperty("Mermaid diagram source, up to 15,000 characters.", 15_000),
  }, ["definition"]),
  browserFunction("zip", "Bundle a small project made of text files into a downloadable ZIP. Provide a JSON object mapping safe relative filenames to file contents.", {
    filename: stringProperty("Optional ZIP filename.", 120),
    files: { type: "object", description: "A map of safe relative project paths to text contents. Keep the complete JSON map under 10,000 characters and use at most 50 files.", additionalProperties: { type: "string" } },
  }, ["files"]),
  browserFunction("youtube", "Look up public YouTube title and available captions/transcript for a specific video URL.", {
    url: stringProperty("YouTube video URL.", 2_048),
    language: stringProperty("Caption language such as en or hi.", 16),
  }, ["url"]),
  browserFunction("wiki", "Look up a public Wikipedia summary or Wiktionary definition using MediaWiki.", {
    term: stringProperty("Encyclopedia topic or dictionary word.", 180),
    mode: { type: "string", enum: ["wikipedia", "dictionary"] },
  }, ["term"]),
  browserFunction("weather", "Get live Open-Meteo current weather, hourly forecast, wind, and air-quality information for a city.", {
    city: stringProperty("City or town name.", 120),
  }, ["city"]),
  browserFunction("currency", "Convert a fiat currency or supported crypto amount using the public Coinbase exchange-rate feed.", {
    amount: { type: "number", minimum: 0, maximum: 1_000_000_000 },
    from: stringProperty("Source currency/crypto code such as USD or BTC.", 10),
    to: stringProperty("Target currency/crypto code such as INR or ETH.", 10),
  }, ["amount", "from", "to"]),
  browserFunction("game_lookup", "Look up a public Roblox profile or check a Minecraft Java/Geyser server status.", {
    mode: { type: "string", enum: ["roblox", "minecraft"] },
    query: stringProperty("Roblox username or Minecraft server address.", 120),
  }, ["query"]),
  browserFunction("tts", "Read text aloud with the browser/operating-system speech engine using a selectable local browser voice and speed.", {
    text: stringProperty("Text to speak, maximum 8,000 characters.", 8_000),
    voice: stringProperty("Optional installed speech voice identifier; usually leave blank for the browser default.", 160),
    rate: { type: "number", minimum: 0.5, maximum: 2 },
  }, ["text"]),
];

function assertKnownKeys(args, allowed) {
  if (Object.keys(args).some(key => !allowed.includes(key))) throw new Error("Browser-tool arguments included an unsupported field.");
}

function stringArgument(args, key, maxLength, required = false) {
  const value = args?.[key];
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > maxLength || (required && !value.trim())) {
    throw new Error(`Browser tool argument “${key}” must be text${required ? " and cannot be empty" : ""} (maximum ${maxLength} characters).`);
  }
  return value;
}

export function normalizeAIClientToolArguments(name, args) {
  if (!AI_CLIENT_TOOL_NAMES.has(name) || !args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid browser-tool request.");
  switch (name) {
    case "deep_scrape": assertKnownKeys(args, ["url"]); return { url: stringArgument(args, "url", 2_048, true) };
    case "bulk_links":
      assertKnownKeys(args, ["url", "mode"]);
      if (args.mode !== undefined && !["links", "images", "sitemap"].includes(args.mode)) throw new Error("Choose links, images, or sitemap mode.");
      return { url: stringArgument(args, "url", 2_048, true), mode: args.mode || "links" };
    case "html_sandbox":
      assertKnownKeys(args, ["html", "css", "javascript"]);
      return {
      html: stringArgument(args, "html", 12_000), css: stringArgument(args, "css", 12_000), javascript: stringArgument(args, "javascript", 12_000),
    };
    case "python_runner":
    case "js_worker": assertKnownKeys(args, ["code"]); return { code: stringArgument(args, "code", 10_000, true) };
    case "image_generate": {
      assertKnownKeys(args, ["prompt", "width", "height"]);
      const dimensions = [512, 768, 1024, 1536];
      return {
        prompt: stringArgument(args, "prompt", 600, true),
        width: String(dimensions.includes(Number(args.width)) ? Number(args.width) : 1024),
        height: String(dimensions.includes(Number(args.height)) ? Number(args.height) : 1024),
      };
    }
    case "qr": assertKnownKeys(args, ["text"]); return { text: stringArgument(args, "text", 2_000, true) };
    case "chart": {
      assertKnownKeys(args, ["title", "chartType", "chartData"]);
      const chartData = args.chartData;
      if (!chartData || typeof chartData !== "object" || Array.isArray(chartData)) throw new Error("Chart data must include labels and datasets.");
      const data = JSON.stringify(chartData);
      if (data.length > 10_000) throw new Error("Chart data must fit within 10,000 characters.");
      return {
        title: stringArgument(args, "title", 120),
        chartType: ["line", "pie", "doughnut", "radar"].includes(args.chartType) ? args.chartType : "bar",
        data,
      };
    }
    case "mermaid": assertKnownKeys(args, ["definition"]); return { definition: stringArgument(args, "definition", 15_000, true) };
    case "zip": {
      assertKnownKeys(args, ["filename", "files"]);
      const files = args.files;
      if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("ZIP files must be an object of relative filenames and text contents.");
      const entries = Object.entries(files);
      if (!entries.length || entries.length > 50 || entries.some(([, content]) => typeof content !== "string")) throw new Error("ZIP files must contain 1-50 text files.");
      const source = JSON.stringify(files);
      if (source.length > 10_000) throw new Error("AI-created ZIP projects are limited to 10,000 characters per request.");
      return { filename: stringArgument(args, "filename", 120), files: source };
    }
    case "youtube": assertKnownKeys(args, ["url", "language"]); return { url: stringArgument(args, "url", 2_048, true), language: stringArgument(args, "language", 16) || "en" };
    case "wiki":
      assertKnownKeys(args, ["term", "mode"]);
      if (args.mode !== undefined && !["wikipedia", "dictionary"].includes(args.mode)) throw new Error("Choose Wikipedia or dictionary mode.");
      return { term: stringArgument(args, "term", 180, true), mode: args.mode || "wikipedia" };
    case "weather": assertKnownKeys(args, ["city"]); return { city: stringArgument(args, "city", 120, true) };
    case "currency": {
      assertKnownKeys(args, ["amount", "from", "to"]);
      const amount = Number(args.amount);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) throw new Error("Currency amount must be between 0 and 1,000,000,000.");
      return { amount: String(amount), from: stringArgument(args, "from", 10, true), to: stringArgument(args, "to", 10, true) };
    }
    case "game_lookup":
      assertKnownKeys(args, ["mode", "query"]);
      if (args.mode !== undefined && !["roblox", "minecraft"].includes(args.mode)) throw new Error("Choose Roblox or Minecraft mode.");
      return { mode: args.mode || "roblox", query: stringArgument(args, "query", 120, true) };
    case "tts": {
      assertKnownKeys(args, ["text", "voice", "rate"]);
      const rate = Number(args.rate);
      return { text: stringArgument(args, "text", 8_000, true), voice: stringArgument(args, "voice", 160), rate: Number.isFinite(rate) ? String(Math.min(2, Math.max(0.5, rate))) : "1" };
    }
    default: throw new Error("That browser tool is not available to AI tool-calling.");
  }
}
