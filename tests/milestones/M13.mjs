import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { runOllamaFixtureDiscovery } from "../../dist/model/ollama-discovery.js";

test("local model stub drives two observed fixture transitions", { timeout: 20_000 }, async (context) => {
  const model = "fixture-model:latest", digest = "a".repeat(64);
  const calls = [];
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/tags") return response.end(JSON.stringify({ models: [{ name: model, digest }] }));
    let body = "";
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body);
    calls.push(input);
    if (calls.length === 1) return response.end(JSON.stringify({ model, done: true, message: { content: '{"ready":true}' } }));
    const observation = JSON.parse(input.messages.at(-1).content);
    const decision = observation.controls.length
      ? { type: "click", stateId: observation.stateId, controlId: observation.controls[0].id }
      : { type: "terminal", stateId: observation.stateId, message: "Done" };
    response.end(JSON.stringify({ model, done: true, message: { content: JSON.stringify(decision) }, prompt_eval_count: 10, eval_count: 5 }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const run = await runOllamaFixtureDiscovery(session.page, { baseUrl, model, expectedDigest: digest });
  assert.equal(run.ready, true);
  assert.equal(run.result.stopReason, "terminal");
  assert.deepEqual(run.result.edges.map((edge) => edge.destination.path), ["/workspace", "/summary"]);
  assert.equal(run.timings.length, 3);
  assert.ok(run.timings.every((entry) => entry.durationMs >= 0 && entry.promptTokens === 10 && entry.outputTokens === 5));
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(1).every((call) => call.stream === false && call.think === false && call.format && call.options.num_predict === 256));
});

test("failed readiness prevents discovery requests and fixture actions", { timeout: 20_000 }, async (context) => {
  let requests = 0;
  const server = createServer((_request, response) => { requests++; response.end(JSON.stringify({ models: [] })); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const result = await runOllamaFixtureDiscovery(session.page, { baseUrl: `http://127.0.0.1:${server.address().port}`, model: "fixture:latest", expectedDigest: "a".repeat(64) });
  assert.equal(result.ready, false);
  assert.equal(requests, 1);
  assert.equal(new URL(session.page.url()).pathname, "/");
});

test("caller mutations cannot redirect inference after readiness starts", { timeout: 20_000 }, async (context) => {
  const model = "fixture:latest", digest = "a".repeat(64);
  let diverted = 0;
  const other = createServer((_request, response) => { diverted++; response.end("{}"); });
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  context.after(() => new Promise((resolve) => other.close(resolve)));
  const calls = [];
  let options;
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/tags") {
      options.baseUrl = `http://127.0.0.1:${other.address().port}`;
      options.model = "other:latest";
      return response.end(JSON.stringify({ models: [{ name: model, digest }] }));
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body);
    calls.push(input);
    if (calls.length === 1) return response.end(JSON.stringify({ model, done: true, message: { content: '{"ready":true}' } }));
    const observation = JSON.parse(input.messages.at(-1).content);
    response.end(JSON.stringify({ model, done: true, message: { content: JSON.stringify({ type: "terminal", stateId: observation.stateId, message: "Done" }) } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  options = { baseUrl: `http://127.0.0.1:${server.address().port}`, model, expectedDigest: digest };
  const result = await runOllamaFixtureDiscovery(session.page, options);
  assert.equal(result.ready, true);
  assert.equal(result.result.stopReason, "terminal");
  assert.equal(diverted, 0);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.model === model));
});
