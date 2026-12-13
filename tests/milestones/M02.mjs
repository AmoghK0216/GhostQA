import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../../dist/server/index.js", import.meta.url));

test("GhostQA falls back from a busy port to a numerical loopback address", { timeout: 10_000 }, async (context) => {
  const occupied = createServer();
  occupied.listen(0, "127.0.0.1");
  await once(occupied, "listening");
  context.after(() => new Promise((resolve, reject) => {
    occupied.close((error) => error ? reject(error) : resolve());
  }));
  const requestedPort = occupied.address().port;

  const server = spawn(process.execPath, [entry], {
    env: { ...process.env, GHOSTQA_PORT: String(requestedPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(server, "exit");
  const output = createInterface({ input: server.stdout });
  const diagnostics = createInterface({ input: server.stderr });
  context.after(async () => {
    output.close();
    diagnostics.close();
    server.kill();
    await exited;
  });

  const [[line], [warning]] = await Promise.race([
    Promise.all([once(output, "line"), once(diagnostics, "line")]),
    exited.then(([code]) => assert.fail(`GhostQA exited before startup (code ${code}).`)),
  ]);
  assert.match(line, /^GhostQA is listening at http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.match(warning, new RegExp(`\\b${requestedPort}\\b.*(?:in use|busy|unavailable)`, "i"));
  const address = new URL(line.slice("GhostQA is listening at ".length));
  assert.notEqual(Number(address.port), requestedPort);
  const response = await fetch(address, { signal: context.signal });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<h1>GhostQA<\/h1>/);
});

test("GhostQA rejects an invalid port with a configuration diagnostic", { timeout: 10_000 }, async () => {
  const server = spawn(process.execPath, [entry], {
    env: { ...process.env, GHOSTQA_PORT: "65536" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  server.stderr.setEncoding("utf8").on("data", (data) => { stderr += data; });
  const [code] = await once(server, "close");
  assert.notEqual(code, 0);
  assert.match(stderr, /GHOSTQA_PORT/);
});
