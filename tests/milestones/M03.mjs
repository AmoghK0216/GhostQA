import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = new URL("../../", import.meta.url);

test("the navigation fixture enforces two steps and resets to its initial state", { timeout: 10_000 }, async (context) => {
  const { scripts } = JSON.parse(await readFile(new URL("package.json", project), "utf8"));
  const entry = scripts.fixture?.match(/^node (dist\/\S+)$/)?.[1];
  assert.ok(entry, "npm run fixture must expose the built fixture process");

  const server = spawn(process.execPath, [entry, "navigation-home"], {
    cwd: fileURLToPath(project),
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(server, "exit");
  const output = createInterface({ input: server.stdout });
  context.after(async () => {
    output.close();
    server.kill();
    await exited;
  });

  const [line] = await Promise.race([
    once(output, "line"),
    exited.then(([code]) => assert.fail(`Fixture exited before startup (code ${code}).`)),
  ]);
  const address = line.match(/^GhostQA fixture navigation-home is listening at (http:\/\/127\.0\.0\.1:\d+\/)$/)?.[1];
  assert.ok(address);
  const request = (path, method = "GET") =>
    fetch(new URL(path, address), { method, signal: context.signal });

  const initial = await request("/");
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("x-ghostqa-fixture-version"), "1");
  const home = await initial.text();
  assert.match(home, /<h1>Navigation demo<\/h1>/);
  assert.match(home, /Not started/);
  const workspaceLink = home.match(/<a href="([^"]+)">Open workspace<\/a>/)?.[1];
  assert.equal(workspaceLink, "/workspace");
  assert.equal((await request("/summary")).status, 409);

  const workspace = await request(workspaceLink);
  assert.equal(workspace.status, 200);
  const workspacePage = await workspace.text();
  assert.match(workspacePage, /<h1>Workspace<\/h1>/);
  const summaryLink = workspacePage.match(/<a href="([^"]+)">View summary<\/a>/)?.[1];
  assert.equal(summaryLink, "/summary");

  const summary = await request(summaryLink);
  assert.equal(summary.status, 200);
  assert.match(await summary.text(), /<h1>Summary<\/h1>/);
  assert.equal((await request("/reset", "POST")).status, 204);
  assert.match(await (await request("/")).text(), /Not started/);
  assert.equal((await request(summaryLink)).status, 409);
});
