import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = new URL("../../", import.meta.url);

function checkSetup(env) {
  assert.ok(process.env.npm_execpath, "Run M06 via npm run verify -- M06.");
  const result = spawnSync(process.execPath, [
    process.env.npm_execpath, "run", "setup", "--", "--check",
  ], {
    cwd: fileURLToPath(project),
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.ifError(result.error);
  return result;
}

test("native setup checks the installed Chromium version from the Playwright pin", async () => {
  const env = { ...process.env };
  delete env.PLAYWRIGHT_BROWSERS_PATH;
  const manifest = new URL("node_modules/playwright-core/browsers.json", project);
  const { browsers } = JSON.parse(await readFile(manifest, "utf8"));
  const pinned = browsers.find((browser) => browser.name === "chromium-headless-shell");
  assert.ok(pinned?.browserVersion);

  const result = checkSetup(env);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`GhostQA Chromium ${pinned.browserVersion} is ready.`), result.stdout);
});

test("check-only setup explains a missing browser without downloading it", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-missing-browser-"));
  context.after(() => rmdir(directory));

  const result = checkSetup({ ...process.env, PLAYWRIGHT_BROWSERS_PATH: directory });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /Run npm run setup to install the pinned Chromium browser\./);
  assert.deepEqual(await readdir(directory), []);
});
