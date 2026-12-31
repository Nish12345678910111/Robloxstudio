import test from "node:test";
import assert from "node:assert/strict";
import { runExtraBrowserTool } from "../cloudflare-pages/src/shared/nish-ai-extra-tools.js";
import { EXTRA_BROWSER_TOOL_IDS, EXTRA_BROWSER_TOOLS, sanitizeClientToolArguments } from "../cloudflare-pages/src/shared/nish-ai-browser-tools.js";

function artifact(content, filename, mediaType) { return { id: `test-${filename}`, filename, mediaType, content }; }
async function blobArtifact(blob, filename, mediaType) { return { ...artifact(Buffer.from(await blob.arrayBuffer()).toString("base64"), filename, mediaType), encoding: "base64", size: blob.size }; }
function baseDeps(extra = {}) {
  return {
    signal: undefined,
    fetchImpl: async () => { throw new Error("Unexpected network request"); },
    isolatedRunner: async (operation, input) => operation(input),
    textToArtifact: artifact,
    blobToArtifact: blobArtifact,
    cdns: { qrcode: "https://cdn.jsdelivr.net/npm/qrcode@1.5.4/build/qrcode.min.js", jszip: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js" },
    workspaceFiles: [],
    ...extra,
  };
}

function dataUri(value) { return Buffer.from(JSON.stringify(value)).toString("base64url"); }

const REQUIRED_TOOL_IDS = [
  "run_curl", "dns_lookup", "inspect_ssl_headers", "extract_webpage_links", "json_transform_query",
  "csv_analyze_convert", "regex_test_extract", "jwt_decode_inspect", "hash_encode_decode", "generate_uuid_password",
  "generate_qr_svg", "generate_chart_svg", "generate_mermaid_diagram", "create_zip_bundle", "diff_compare_texts",
  "markdown_to_html_doc", "cron_schedule_explain", "ip_subnet_calculate", "color_palette_contrast",
  "summarize_readability_stats", "search_workspace_files", "patch_workspace_file", "delete_workspace_file",
  "github_repo_info", "npm_pypi_package_lookup",
];

test("all requested assistant-callable tools have strict schemas and browser implementations", () => {
  const definitions = new Map(EXTRA_BROWSER_TOOLS.map(tool => [tool.function.name, tool.function.parameters]));
  assert.ok(REQUIRED_TOOL_IDS.every(id => EXTRA_BROWSER_TOOL_IDS.includes(id)));
  assert.ok(REQUIRED_TOOL_IDS.every(id => definitions.has(id)));
  for (const id of REQUIRED_TOOL_IDS) {
    const schema = definitions.get(id);
    assert.equal(schema.additionalProperties, false, `${id} rejects unknown arguments`);
  }
  assert.deepEqual({ ...sanitizeClientToolArguments("run_curl", { url: "https://example.com", extra: true }, EXTRA_BROWSER_TOOLS) }, { url: "https://example.com" });
  assert.deepEqual({ ...sanitizeClientToolArguments("json_transform_query", { input: "{}", operation: "count", extra: true }, EXTRA_BROWSER_TOOLS) }, { input: "{}", operation: "count" });
});

test("HTTP, DNS, TLS-header, and webpage-link tools use bounded safe public requests", async () => {
  const requests = [];
  const deps = baseDeps({ fetchImpl: async (url, options) => {
    requests.push({ url: new URL(url), options });
    if (new URL(url).hostname === "cloudflare-dns.com") return new Response(JSON.stringify({ Status: 0, Answer: [{ name: "example.com", TTL: 60, data: "93.184.216.34" }] }), { headers: { "content-type": "application/dns-json" } });
    if (options.method === "HEAD") return new Response(null, { headers: { "strict-transport-security": "max-age=31536000", "content-security-policy": "default-src 'self'" } });
    if (new URL(url).pathname === "/post") return new Response(JSON.stringify({ json: JSON.parse(options.body) }), { headers: { "content-type": "application/json" } });
    return new Response('<html><a href="/docs">Docs</a><a href="https://example.org/help">Help</a><a href="javascript:alert(1)">bad</a></html>', { headers: { "content-type": "text/html" } });
  } });
  const curl = await runExtraBrowserTool("run_curl", { url: "https://example.com/api", method: "GET" }, deps);
  assert.match(curl.content, /HTTP 200/);
  assert.equal(requests.at(-1).options.credentials, "omit");
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://example.com/api", method: "GET" }, baseDeps({
    fetchImpl: async () => { throw new TypeError("Failed to fetch"); },
  })), /request was blocked by the browser or the public service did not permit cross-origin access/);
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://example.com/post", method: "POST", body: "{}" }, deps), /POST is allowed only/);
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://example.com:8443/api" }, deps), /standard port/);
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://example.com/api?access_token=private" }, deps), /secret parameters/);
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://example.com/api", headers: "X-Client-Secret: private" }, deps), /Credentials/);
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://httpbin.org/post", method: "POST", body: JSON.stringify({ clientSecret: "private" }) }, deps), /secret fields/);
  const post = await runExtraBrowserTool("run_curl", { url: "https://httpbin.org/post", method: "POST", body: "{\"ok\":true}" }, deps);
  assert.match(post.content, /POST/);
  await assert.rejects(runExtraBrowserTool("run_curl", { url: "https://127.0.0.1/admin" }, deps), /Private/);
  const dns = await runExtraBrowserTool("dns_lookup", { hostname: "example.com", recordType: "A" }, deps);
  assert.match(dns.content, /93\.184\.216\.34/);
  const ssl = await runExtraBrowserTool("inspect_ssl_headers", { url: "https://example.com" }, deps);
  assert.match(ssl.content, /strict-transport-security: max-age=31536000/);
  assert.match(ssl.content, /cannot inspect certificate chains/);
  const links = await runExtraBrowserTool("extract_webpage_links", { url: "https://example.com", maxLinks: 10 }, deps);
  assert.match(links.content, /https:\/\/example\.com\/docs/);
  assert.doesNotMatch(links.content, /javascript:/);
});

test("JSON and CSV transforms validate input and escape spreadsheet formulas", async () => {
  const json = await runExtraBrowserTool("json_transform_query", {
    input: JSON.stringify({ rows: [{ name: "Ada", score: 10 }, { name: "Lin", score: 5 }] }), operation: "filter", path: "rows", field: "score", equals: "10",
  }, baseDeps());
  assert.match(json.content, /Ada/);
  const csv = await runExtraBrowserTool("csv_analyze_convert", { input: JSON.stringify([{ name: "Ada", note: "=1+1" }]), operation: "json_to_csv" }, baseDeps());
  assert.match(csv.artifacts[0].content, /'=1\+1/);
  const stats = await runExtraBrowserTool("csv_analyze_convert", { input: "name,value\nAda,3\nLin,7", operation: "analyze" }, baseDeps());
  assert.match(stats.artifacts[0].content, /\"average\": 5/);
  await assert.rejects(runExtraBrowserTool("json_transform_query", { input: "{}", operation: "query", path: "__proto__.polluted" }, baseDeps()), /safe dot-separated/);
});

test("isolated regex, JWT inspection, hashing, and secure random generation work without external services", async () => {
  const regex = await runExtraBrowserTool("regex_test_extract", { pattern: "(cat)", text: "cat dog cat", flags: "g" }, baseDeps());
  assert.match(regex.content, /Matches: 2/);
  const token = `${dataUri({ alg: "none", typ: "JWT" })}.${dataUri({ sub: "123", exp: Math.floor(Date.now() / 1000) + 3600 })}.signature`;
  const jwt = await runExtraBrowserTool("jwt_decode_inspect", { token }, baseDeps());
  assert.match(jwt.content, /signature NOT verified/);
  const hash = await runExtraBrowserTool("hash_encode_decode", { operation: "sha256", input: "abc" }, baseDeps());
  assert.match(hash.content, /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/);
  const generated = await runExtraBrowserTool("generate_uuid_password", { kind: "uuid", count: 2 }, baseDeps());
  assert.equal((generated.artifacts[0].content.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) || []).length, 2);
  await assert.rejects(runExtraBrowserTool("generate_uuid_password", { kind: "password", lowercase: false, uppercase: false, digits: false, symbols: false }, baseDeps()), /Enable at least one/);
});

test("QR, chart, Mermaid, ZIP, diff, and Markdown tools create local self-contained artifacts", async () => {
  const deps = baseDeps({ isolatedRunner: async (operation, input) => {
    globalThis.QRCode = { toString: async (_text, options) => `<svg xmlns="http://www.w3.org/2000/svg" width="${options.width}" height="${options.width}"><rect width="10" height="10"/></svg>` };
    globalThis.JSZip = class { file() {} async generateAsync() { return new Blob(["zip-binary"], { type: "application/zip" }); } };
    return operation(input);
  } });
  const qr = await runExtraBrowserTool("generate_qr_svg", { text: "https://example.com" }, deps);
  assert.equal(qr.artifacts[0].mediaType, "image/svg+xml");
  const chart = await runExtraBrowserTool("generate_chart_svg", { title: "<script>", chartType: "bar", labels: ["A", "B"], values: [2, 3] }, deps);
  assert.match(chart.artifacts[0].content, /&lt;script&gt;/);
  const diagram = await runExtraBrowserTool("generate_mermaid_diagram", { definition: "flowchart TD\nA[Start] --> B[Finish]" }, deps);
  assert.equal(diagram.artifacts[0].mediaType, "image/svg+xml");
  assert.match(diagram.artifacts[0].content, /<marker/);
  const zip = await runExtraBrowserTool("create_zip_bundle", { filename: "project.zip", files: JSON.stringify({ "index.html": "<h1>Hello</h1>" }) }, deps);
  assert.equal(zip.artifacts[0].encoding, "base64");
  await assert.rejects(runExtraBrowserTool("create_zip_bundle", { files: JSON.stringify({ "../escape.txt": "x" }) }, deps), /Unsafe project path/);
  const diff = await runExtraBrowserTool("diff_compare_texts", { before: "one\ntwo", after: "one\nthree" }, deps);
  assert.match(diff.artifacts[0].content, /-two/);
  assert.match(diff.artifacts[0].content, /\+three/);
  const html = await runExtraBrowserTool("markdown_to_html_doc", { title: "Guide", markdown: "# Hello\n\n<script>alert(1)</script>\n\n- **safe**" }, deps);
  assert.match(html.artifacts[0].content, /&lt;script&gt;/);
  assert.doesNotMatch(html.artifacts[0].content, /<script>/);
});

test("cron, CIDR, color, readability, and workspace tools return accurate bounded results", async () => {
  const cron = await runExtraBrowserTool("cron_schedule_explain", { expression: "* * * * *", timezone: "Asia/Kolkata" }, baseDeps());
  assert.match(cron.content, /Timezone for next runs: Asia\/Kolkata/);
  assert.equal((cron.content.match(/20\d\d-\d\d-\d\dT/g) || []).length, 5);
  const subnet = await runExtraBrowserTool("ip_subnet_calculate", { cidr: "192.168.1.23/24" }, baseDeps());
  assert.match(subnet.content, /Network: 192\.168\.1\.0\/24/);
  assert.match(subnet.content, /Broadcast: 192\.168\.1\.255/);
  const palette = await runExtraBrowserTool("color_palette_contrast", { baseColor: "#336699", foreground: "#ffffff", background: "#000000" }, baseDeps());
  assert.match(palette.content, /WCAG AAA/);
  const readable = await runExtraBrowserTool("summarize_readability_stats", { text: "The cat sat. The dog ran." }, baseDeps());
  assert.match(readable.content, /\"words\": 6/);
  const found = await runExtraBrowserTool("search_workspace_files", { query: "needle", path: "src" }, baseDeps({ workspaceFiles: [{ filename: "src/app.js", content: "first\nneedle found" }, { filename: "other.txt", content: "needle" }] }));
  assert.match(found.content, /src\/app\.js:2:needle found/);
  assert.doesNotMatch(found.content, /other\.txt/);
  await assert.rejects(runExtraBrowserTool("ip_subnet_calculate", { cidr: "999.0.0.1/24" }, baseDeps()), /octets/);
});

test("public GitHub and package lookups sanitize paths and summarize registry metadata", async () => {
  const deps = baseDeps({ fetchImpl: async url => {
    const target = new URL(url);
    if (target.hostname === "api.github.com") return new Response(JSON.stringify({ full_name: "nish/tool", html_url: "https://github.com/nish/tool", stargazers_count: 4, forks_count: 2, default_branch: "main", license: { spdx_id: "MIT" } }));
    if (target.hostname === "registry.npmjs.org") return new Response(JSON.stringify({ name: "demo-package", description: "Demo", "dist-tags": { latest: "1.2.3" }, versions: { "1.2.3": { dependencies: { safe: "^1.0.0" } } }, license: "MIT" }));
    if (target.hostname === "pypi.org") return new Response(JSON.stringify({ info: { name: "demo-package", version: "2.0", summary: "Demo PyPI", license: "MIT" } }));
    throw new Error("Unexpected network target");
  } });
  const repo = await runExtraBrowserTool("github_repo_info", { owner: "nish", repository: "tool" }, deps);
  assert.match(repo.content, /nish\/tool/);
  const npm = await runExtraBrowserTool("npm_pypi_package_lookup", { ecosystem: "npm", package: "demo-package" }, deps);
  assert.match(npm.content, /1\.2\.3/);
  const pypi = await runExtraBrowserTool("npm_pypi_package_lookup", { ecosystem: "pypi", package: "demo-package" }, deps);
  assert.match(pypi.content, /Demo PyPI/);
  await assert.rejects(runExtraBrowserTool("github_repo_info", { owner: "../private", repository: "x" }, deps), /simple public/);
  await assert.rejects(runExtraBrowserTool("github_repo_info", { owner: "", repository: "x" }, deps), /Provide both a public GitHub owner and repository name.*selected-repository GitHub tools/i);
});
