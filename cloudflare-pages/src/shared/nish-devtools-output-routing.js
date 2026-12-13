const TEXT_OUTPUT_EXTENSIONS = new Set([
  "b64", "c", "cc", "conf", "cpp", "css", "csv", "diff", "go", "h", "html", "java", "js", "json", "jsx", "lua", "luau", "md", "markdown", "mjs", "py", "rs", "sh", "sql", "svg", "toml", "ts", "tsx", "txt", "tsv", "vtt", "xml", "yaml", "yml",
]);
const TEXT_APPLICATION_TYPES = new Set([
  "application/ecmascript", "application/javascript", "application/json", "application/sql", "application/toml", "application/typescript", "application/xml", "application/yaml", "image/svg+xml",
]);

function safeOutputFilename(value) {
  const filename = String(value || "output.txt").replaceAll("\\", "/").split("/").filter(Boolean).at(-1) || "output.txt";
  return filename.replace(/[\u0000-\u001f\u007f]/g, "_").slice(0, 160) || "output.txt";
}

function safeOutputMediaType(value) {
  const source = String(value || "application/octet-stream").trim().slice(0, 128);
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+(?:\s*;\s*[a-z0-9._-]+=[a-z0-9._-]+)*$/i.test(source)
    ? source.toLowerCase()
    : "application/octet-stream";
}

export function createNishDevToolRoutePayload(result) {
  if (!result || typeof result !== "object") throw new Error("Choose a completed tool result to route.");
  const filename = safeOutputFilename(result.filename);
  const mediaType = safeOutputMediaType(result.mediaType || result.blob?.type);
  const text = typeof result.text === "string" ? result.text : "";
  const baseMediaType = mediaType.split(";", 1)[0];
  const extension = filename.split(".").at(-1)?.toLowerCase() || "";
  const blob = typeof Blob !== "undefined" && result.blob instanceof Blob ? result.blob : null;
  const textOutput = typeof result.text === "string" && (
    !blob || baseMediaType.startsWith("text/") || TEXT_APPLICATION_TYPES.has(baseMediaType) || TEXT_OUTPUT_EXTENSIONS.has(extension)
  );

  if (textOutput) return { kind: "text", filename, mediaType, input: text, files: [] };
  if (blob) {
    if (typeof File === "undefined") throw new Error("This browser cannot route binary output as a local file.");
    const file = new File([blob], filename, { type: mediaType, lastModified: 0 });
    return { kind: "file", filename, mediaType, input: "", files: [file] };
  }
  if (typeof result.text === "string") return { kind: "text", filename, mediaType, input: text, files: [] };
  throw new Error("This result does not contain text or a downloadable file to route.");
}

export function createNishDevToolRouteOptions(tools, currentSlug = "") {
  return (Array.isArray(tools) ? tools : []).flatMap(tool => {
    if (!tool || typeof tool.slug !== "string" || !tool.slug || tool.slug === currentSlug) return [];
    const label = String(tool.title || tool.slug);
    return [{
      value: tool.slug,
      label,
      searchText: `${label} ${tool.category || ""} ${tool.slug} ${tool.description || ""}`.trim(),
    }];
  });
}
