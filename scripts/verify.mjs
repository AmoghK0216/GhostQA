import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const directory = new URL("../tests/milestones/", import.meta.url);
const [milestone, ...extra] = process.argv.slice(2);
const checks = (await readdir(directory))
  .filter((name) => /^M\d+\.mjs$/.test(name))
  .sort((first, second) => Number(first.slice(1, -4)) - Number(second.slice(1, -4)));
const selected = milestone === "all" ? checks : checks.filter((name) => name === `${milestone}.mjs`);

if (extra.length > 0 || selected.length === 0) {
  console.error("Provide 'all' or an existing milestone ID to verify.");
  process.exitCode = 1;
} else {
  for (const check of selected) {
    const path = fileURLToPath(new URL(check, directory));
    const result = spawnSync(process.execPath, ["--test", path], { stdio: "inherit" });
    if (result.error) {
      console.error(result.error.message);
    }
    if (result.status !== 0) {
      process.exitCode = 1;
      break;
    }
  }
}
