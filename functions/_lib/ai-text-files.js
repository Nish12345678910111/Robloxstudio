const MIME_BY_EXTENSION = {
  txt: "text/plain", text: "text/plain", log: "text/plain", cfg: "text/plain", conf: "text/plain", ini: "text/plain", env: "text/plain", properties: "text/plain", lock: "text/plain", editorconfig: "text/plain", gitignore: "text/plain", gitattributes: "text/plain", dockerfile: "text/plain", dockerignore: "text/plain", makefile: "text/plain",
  md: "text/markdown", markdown: "text/markdown", mdx: "text/markdown",
  json: "application/json", jsonld: "application/ld+json", jsonl: "text/plain", jsonc: "text/plain", json5: "application/json5",
  csv: "text/csv", tsv: "text/tab-separated-values",
  html: "text/html", htm: "text/html", xhtml: "application/xhtml+xml",
  css: "text/css", scss: "text/x-scss", sass: "text/x-sass", less: "text/x-less",
  js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript", jsx: "text/jsx", ts: "text/x-typescript", mts: "text/x-typescript", cts: "text/x-typescript", tsx: "text/tsx",
  vue: "text/plain", svelte: "text/plain", astro: "text/plain",
  xml: "application/xml", xsd: "application/xml", xsl: "application/xml", wsdl: "application/xml", toml: "application/toml", yaml: "application/yaml", yml: "application/yaml",
  py: "text/x-python", pyw: "text/x-python", ipynb: "application/json", rb: "text/x-ruby", php: "text/x-php", java: "text/x-java", kt: "text/x-kotlin", kts: "text/x-kotlin", go: "text/x-go", rs: "text/x-rust", c: "text/x-c", h: "text/x-c", cc: "text/x-c++src", cpp: "text/x-c++src", cxx: "text/x-c++src", hpp: "text/x-c++src", hxx: "text/x-c++src", cs: "text/x-csharp", swift: "text/x-swift", scala: "text/x-scala", sc: "text/x-scala", pl: "text/x-perl", pm: "text/x-perl", r: "text/x-r-source", lua: "text/plain", luau: "text/plain", sql: "application/sql",
  sh: "text/x-shellscript", bash: "text/x-shellscript", zsh: "text/x-shellscript", fish: "text/x-shellscript", ps1: "text/plain", bat: "text/plain", cmd: "text/plain", diff: "text/plain", patch: "text/plain", gradle: "text/plain", groovy: "text/plain", ex: "text/plain", exs: "text/plain", hs: "text/plain", lhs: "text/plain", fs: "text/plain", fsx: "text/plain", clj: "text/plain", cljs: "text/plain", edn: "text/plain", dart: "text/plain", m: "text/plain", mm: "text/plain", vim: "text/plain", rst: "text/plain", tex: "text/plain",
};

const MIME_DEFAULT_EXTENSION = new Map([
  ["text/plain", "txt"], ["text/markdown", "md"], ["application/json", "json"], ["application/ld+json", "jsonld"], ["application/json5", "json5"],
  ["text/csv", "csv"], ["text/tab-separated-values", "tsv"], ["text/html", "html"], ["application/xhtml+xml", "xhtml"], ["text/css", "css"],
  ["text/javascript", "js"], ["text/jsx", "jsx"], ["text/x-typescript", "ts"], ["text/tsx", "tsx"], ["text/x-scss", "scss"], ["text/x-sass", "sass"], ["text/x-less", "less"],
  ["application/xml", "xml"], ["application/toml", "toml"], ["application/yaml", "yaml"], ["text/yaml", "yaml"], ["text/x-yaml", "yaml"], ["application/x-yaml", "yaml"], ["text/x-python", "py"], ["text/x-ruby", "rb"], ["text/x-php", "php"],
  ["text/x-java", "java"], ["text/x-kotlin", "kt"], ["text/x-go", "go"], ["text/x-rust", "rs"], ["text/x-c", "c"], ["text/x-c++src", "cpp"],
  ["text/x-csharp", "cs"], ["text/x-swift", "swift"], ["text/x-scala", "scala"], ["text/x-perl", "pl"], ["text/x-r-source", "r"], ["text/x-shellscript", "sh"], ["application/sql", "sql"],
]);

const UNSAFE_BINARY_EXTENSIONS = new Set([
  "aab", "app", "appx", "apk", "bin", "cab", "class", "com", "deb", "dll", "dmg", "dylib", "exe", "ipa", "jar", "msi", "msp", "msix", "ocx", "pkg", "pif", "rpm", "so", "wasm",
  "7z", "ace", "arj", "bz", "bz2", "gz", "iso", "lha", "lz", "lz4", "rar", "tar", "tgz", "xz", "z", "zip", "zst",
  "accdb", "db", "mdb", "sqlite", "sqlite3",
  "doc", "docm", "docx", "dot", "dotm", "dotx", "epub", "key", "numbers", "odf", "odb", "odc", "odg", "odm", "odp", "ods", "odt", "otg", "otp", "ots", "ott", "pages", "pdf", "pot", "potm", "potx", "ppa", "ppam", "pps", "ppsm", "ppsx", "ppt", "pptm", "pptx", "pub", "vsd", "vsdx", "xls", "xlsb", "xlsm", "xlsx", "xlt", "xltm", "xltx",
  "ai", "apng", "avif", "bmp", "cr2", "cur", "dng", "gif", "heic", "heif", "ico", "jpeg", "jpg", "nef", "png", "psb", "psd", "raw", "svg", "tif", "tiff", "webp", "xcf",
  "aac", "aiff", "avi", "flac", "flv", "m4a", "m4v", "mkv", "mov", "mp3", "mp4", "mpeg", "mpg", "ogg", "opus", "wav", "webm", "wma", "wmv",
  "otf", "ttf", "woff", "woff2",
]);

export const SAFE_TEXT_FILE_MEDIA_TYPES = Object.freeze([...MIME_DEFAULT_EXTENSION.keys(), "text/yaml", "text/x-yaml", "application/x-yaml"]);
export const TEXT_FILE_DEFAULT_EXTENSIONS = MIME_DEFAULT_EXTENSION;
export const TEXT_FILE_EXTENSION_MEDIA_TYPES = Object.freeze({ ...MIME_BY_EXTENSION });
export const UNSAFE_TEXT_FILE_EXTENSIONS = UNSAFE_BINARY_EXTENSIONS;

export function safeTextFileExtension(filename) {
  const name = String(filename || "").trim().replaceAll("\\", "/").split("/").at(-1) || "";
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name) || name.endsWith(".")) throw new Error("Choose a safe text filename up to 120 characters.");
  const dot = name.lastIndexOf(".");
  if (dot <= 0) {
    const dotfileType = name.slice(1).toLowerCase();
    if (UNSAFE_BINARY_EXTENSIONS.has(dotfileType)) throw new Error(`.${dotfileType} is a binary, executable, or format-specific file; use its dedicated generator or a supported binary workflow instead.`);
    return "";
  }
  const extension = name.slice(dot + 1);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(extension)) throw new Error("Choose a filename with a simple text-file extension (letters, numbers, hyphens, or underscores).");
  const normalized = extension.toLowerCase();
  if (UNSAFE_BINARY_EXTENSIONS.has(normalized)) throw new Error(`.${normalized} is a binary, executable, or format-specific file; use its dedicated generator or a supported binary workflow instead.`);
  return normalized;
}

export function safeTextFileMediaType(filename, requestedMediaType = "") {
  const extension = safeTextFileExtension(filename);
  const requested = String(requestedMediaType || "").trim().toLowerCase();
  if (requested && !MIME_DEFAULT_EXTENSION.has(requested)) throw new Error("Choose a safe UTF-8 text, source-code, or configuration media type.");
  const inferred = extension ? MIME_BY_EXTENSION[extension] : "";
  if (inferred && requested && inferred !== requested && requested !== "text/plain") {
    throw new Error(`The media type ${requested} does not match the .${extension} extension; use ${inferred} or omit mediaType.`);
  }
  return inferred || requested || "text/plain";
}

export function isSafeTextFileName(filename) {
  try { safeTextFileExtension(filename); return true; } catch { return false; }
}
