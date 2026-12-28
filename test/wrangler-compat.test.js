import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));

test("Cloudflare Pages Functions use Node.js compatibility and a named D1 binding for Text Share", () => {
  assert.equal(config.pages_build_output_dir, "./cloudflare-pages-dist");
  assert.ok(config.compatibility_flags.includes("nodejs_compat"));
  assert.deepEqual(config.d1_databases, [{
    binding: "DB",
    database_name: "free-text-share-db-nishproductions",
    database_id: "7f1a279b-fb39-4a13-ae78-3763ccd64930",
    migrations_dir: "migrations/text-share",
  }]);
  assert.doesNotMatch(JSON.stringify(config), /DB.{0,40}(?:env|connection|vercel)/i);
});
