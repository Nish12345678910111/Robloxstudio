import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPOSITORY_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_PREFIX = "services/nish-ai-telegramme/";
const SOURCE_DIRECTORY = resolve(REPOSITORY_DIRECTORY, "services/nish-ai-telegramme");
const BUNDLE_DIRECTORY = resolve(REPOSITORY_DIRECTORY, "workers/suga/telegram-bot");

function isLocalOnlyFile(name) {
  return name === "node_modules" || name === ".git" || name === "package-lock.json" ||
    (name.startsWith(".env") && name !== ".env.example");
}

const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "services/nish-ai-telegramme"], {
  cwd: REPOSITORY_DIRECTORY,
}).toString("utf8").split("\0").filter(Boolean);
const packageFiles = tracked
  .filter(path => path.startsWith(SOURCE_PREFIX) && !path.slice(SOURCE_PREFIX.length).split("/").some(isLocalOnlyFile))
  .map(path => path.slice(SOURCE_PREFIX.length))
  .filter(path => path !== "package-lock.json" && existsSync(join(SOURCE_DIRECTORY, path)));
const wanted = new Set(packageFiles);

function pruneDestination(directory, prefix = "") {
  for (const name of readdirSync(directory)) {
    if (name === "node_modules" || (name.startsWith(".env") && name !== ".env.example")) continue;
    const relative = prefix ? `${prefix}/${name}` : name;
    const absolute = join(directory, name);
    if (statSync(absolute).isDirectory()) {
      const hasWantedDescendant = packageFiles.some(path => path.startsWith(`${relative}/`));
      if (hasWantedDescendant) pruneDestination(absolute, relative);
      else rmSync(absolute, { recursive: true, force: true });
    } else if (!wanted.has(relative)) {
      rmSync(absolute, { force: true });
    }
  }
}

mkdirSync(BUNDLE_DIRECTORY, { recursive: true });
pruneDestination(BUNDLE_DIRECTORY);
for (const relative of packageFiles) {
  const source = join(SOURCE_DIRECTORY, relative);
  const destination = join(BUNDLE_DIRECTORY, relative);
  mkdirSync(dirname(destination), { recursive: true });
  if (existsSync(destination) && statSync(destination).isDirectory()) {
    rmSync(destination, { recursive: true, force: true });
  }
  copyFileSync(source, destination);
}
console.log("[Suga bundle] Synced tracked Telegram package files into workers/suga/telegram-bot (local env and node_modules excluded)");

const lock = spawnSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--prefix", "workers/suga"], {
  cwd: REPOSITORY_DIRECTORY,
  stdio: "inherit",
});
if (lock.error) {
  console.error(`[Suga bundle] Could not refresh workspace lockfile (${String(lock.error.code || lock.error.name || "error").replace(/[^A-Za-z0-9_.:-]/g, "_")})`);
  process.exit(1);
}
if (lock.status !== 0) process.exit(Number.isInteger(lock.status) ? lock.status : 1);
console.log("[Suga bundle] Updated workers/suga/package-lock.json");
