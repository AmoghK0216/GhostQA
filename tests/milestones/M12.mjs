import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { probeOllamaReadiness } from "../../dist/model/ollama-readiness.js";

const digest = "a".repeat(64);
const model = "fixture-model:latest";

async function stub(context, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

test("only a matching local model with structured output is ready", async (context) => {
  const requests = [];
  const baseUrl = await stub(context, (request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(request.url === "/api/tags"
      ? { models: [{ name: model, digest }] }
      : { model, message: { content: '{"ready":true}' }, done: true }));
  });
  const result = await probeOllamaReadiness({ baseUrl, model, expectedDigest: digest });
  assert.equal(result.ready, true);
  assert.equal(result.model, model);
  assert.equal(result.digest, digest);
  assert.deepEqual(requests, ["GET /api/tags", "POST /api/chat", "GET /api/tags"]);
});

test("unavailable, mismatched and malformed model responses fail closed", async (context) => {
  const requests = [];
  const baseUrl = await stub(context, (request, response) => {
    requests.push(request.url);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ models: [{ name: model, digest: "b".repeat(64) }] }));
  });
  assert.deepEqual(await probeOllamaReadiness({ baseUrl, model, expectedDigest: digest }), { ready: false, reason: "digest-mismatch" });
  assert.deepEqual(requests, ["/api/tags"]);
  const invalidStructured = await stub(context, (request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(request.url === "/api/tags"
      ? { models: [{ name: model, digest }] }
      : { model, message: { content: "not JSON" }, done: true }));
  });
  assert.deepEqual(await probeOllamaReadiness({ baseUrl: invalidStructured, model, expectedDigest: digest }), { ready: false, reason: "structured-output-unsupported" });
  const closed = createServer();
  closed.listen(0, "127.0.0.1");
  await once(closed, "listening");
  const port = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  const absent = await probeOllamaReadiness({ baseUrl: `http://127.0.0.1:${port}`, model, expectedDigest: digest });
  assert.equal(absent.ready, false);
  assert.equal(absent.reason, "unavailable");
});

test("remote, non-numeric and credential-bearing endpoints are rejected", async () => {
  for (const baseUrl of ["http://localhost:11434", "http://192.0.2.1:11434", "https://127.0.0.1:11434", "http://user:pass@127.0.0.1:11434", "http://127.0.0.1:11434/path", "http://127.0.0.1:11434/?x=1"]) {
    assert.deepEqual(await probeOllamaReadiness({ baseUrl, model, expectedDigest: digest }), { ready: false, reason: "invalid-configuration" });
  }
});
