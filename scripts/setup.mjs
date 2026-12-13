import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === "--check";
if (args.length > 0 && !checkOnly) {
  console.error("Usage: npm run setup [-- --check]");
  process.exit(1);
}

if (checkOnly) {
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
} else {
  process.env.PLAYWRIGHT_BROWSERS_PATH = "0";
  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve("playwright/package.json");
  const manifest = require(manifestPath);
  const cli = resolve(dirname(manifestPath), manifest.bin.playwright);
  const install = spawnSync(process.execPath, [cli, "install", "chromium", "--only-shell"], {
    stdio: "inherit",
  });
  if (install.status !== 0) {
    if (install.error) {
      console.error(install.error.message);
    }
    console.error("Chromium setup failed. Check the installer output, then rerun npm run setup.");
    process.exit(1);
  }
}

const { chromium } = await import("playwright");
try {
  const browser = await chromium.launch();
  const version = browser.version();
  await browser.close();
  console.log(`GhostQA Chromium ${version} is ready.`);
} catch (error) {
  if (error instanceof Error && error.message.includes("Executable doesn't exist")) {
    console.error("Run npm run setup to install the pinned Chromium browser.");
  } else {
    console.error("The pinned Chromium browser could not start.", error);
  }
  process.exitCode = 1;
}
