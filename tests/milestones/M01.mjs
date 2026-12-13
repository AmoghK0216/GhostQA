import { once } from "node:events";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

test("the built GhostQA server renders its placeholder", { timeout: 10_000 }, async (context) => {
  const entry = fileURLToPath(new URL("../../dist/server/index.js", import.meta.url));
  const server = spawn(process.execPath, [entry], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = once(server, "exit");
  const output = createInterface({ input: server.stdout });
  context.after(async () => {
    output.close();
    server.kill();
    await exited;
  });

  const [line] = await Promise.race([
    once(output, "line"),
    exited.then(([code]) => assert.fail(`GhostQA exited before startup (code ${code}).`)),
  ]);
  assert.match(line, /^GhostQA is listening at http:\/\/127\.0\.0\.1:\d+\/$/);
  const address = line.slice("GhostQA is listening at ".length);
  const response = await fetch(address, { signal: context.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
  assert.match(await response.text(), /<main><h1>GhostQA<\/h1><\/main>/);
});
