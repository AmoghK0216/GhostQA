import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { runOllamaFixtureDiscovery } from "../../dist/model/ollama-discovery.js";

test("cancelling delayed inference aborts the request and preserves completed edges", { timeout: 20_000 }, async (context) => {
  const model = "fixture:latest", digest = "a".repeat(64);
  let chats = 0, closed = false;
  let delayedStarted;
  const started = new Promise((resolve) => { delayedStarted = resolve; });
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/tags") return response.end(JSON.stringify({ models: [{ name: model, digest }] }));
    let body = "";
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body);
    chats++;
    if (chats === 1) return response.end(JSON.stringify({ model, done: true, message: { content: '{"ready":true}' } }));
    if (chats === 2) {
      const observation = JSON.parse(input.messages.at(-1).content);
      return response.end(JSON.stringify({ model, done: true, message: { content: JSON.stringify({ type: "click", stateId: observation.stateId, controlId: observation.controls[0].id }) } }));
    }
    response.on("close", () => { closed = true; });
    delayedStarted();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const controller = new AbortController();
  const pending = runOllamaFixtureDiscovery(session.page, { baseUrl: `http://127.0.0.1:${server.address().port}`, model, expectedDigest: digest }, controller.signal);
  await started;
  controller.abort();
  const result = await pending;
  assert.equal(result.ready, true);
  assert.equal(result.result.stopReason, "cancelled");
  assert.equal(result.result.edges.length, 1);
  assert.equal(result.result.edges[0].destination.path, "/workspace");
  assert.equal(result.result.evidence.length, 1);
  assert.equal(chats, 3);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(closed, true);
});
