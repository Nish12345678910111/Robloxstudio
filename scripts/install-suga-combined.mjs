import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const installs = [
  { label: "Auto Pinger worker", args: ["ci", "--prefix", "workers/suga"] },
  { label: "Telegram bot", args: ["ci", "--omit=dev", "--prefix", "services/nish-ai-telegramme"] },
];

for (const install of installs) {
  console.log(`[combined Suga install] Installing ${install.label} dependencies`);
  const result = spawnSync("npm", install.args, { cwd: repositoryDirectory, stdio: "inherit" });
  if (result.error) {
    console.error(`[combined Suga install] Could not install ${install.label} dependencies (${String(result.error.code || result.error.name || "error").replace(/[^A-Za-z0-9_.:-]/g, "_")})`);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(Number.isInteger(result.status) ? result.status : 1);
  }
}
