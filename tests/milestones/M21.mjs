import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { validateTargetScope } from "../../dist/scope/target-scope.js";

const base = { profile: "public", targetUrl: "https://example.com/app", authorized: true };

test("authorized public and exact localhost definitions produce canonical scopes", () => {
  const result = validateTargetScope({ ...base, targetUrl: "HTTPS://EXAMPLE.COM:443/app", pathPrefix: "/app", assetOrigins: ["https://assets.example.com"], excludedPaths: ["/app/admin"] });
  assert.equal(result.ok, true);
  assert.equal(result.scope.origin, "https://example.com");
  assert.equal(result.scope.targetUrl, "https://example.com/app");
  assert.equal(result.scope.profile, "public");
  assert.equal(result.scope.pathPrefix, "/app");
  assert.deepEqual(result.scope.assetOrigins, ["https://assets.example.com"]);
  assert.deepEqual(result.scope.excludedPaths, ["/app/admin"]);
  assert.equal(result.scope.authorized, true);
  const local = validateTargetScope({ profile: "localhost", reservedPorts: [], targetUrl: "http://127.0.0.1:3456/", authorized: true });
  assert.equal(local.ok, true);
  assert.equal(local.scope.origin, "http://127.0.0.1:3456");
});

test("authorization, target and exclusion violations are rejected", () => {
  for (const input of [
    { ...base, authorized: false }, { ...base, authorized: undefined },
    { ...base, targetUrl: "file:///etc/passwd" }, { ...base, targetUrl: "https://user:pass@example.com/" },
    { ...base, targetUrl: "http://127.0.0.1:3456/" }, { ...base, targetUrl: "http://192.168.1.2/" },
    { ...base, profile: "localhost", reservedPorts: [], targetUrl: "http://localhost:3456/" },
    { ...base, profile: "localhost", reservedPorts: [], targetUrl: "http://127.0.0.1/" },
    { ...base, targetUrl: "https://example.com/app?" }, { ...base, targetUrl: "https://example.com/app#" },
    { ...base, excludedPaths: ["/app"] }, { ...base, excludedPaths: ["/app/%2e%2e/admin"] },
    { ...base, profile: "localhost", targetUrl: "http://127.0.0.1:3456/", reservedPorts: [3456] },
    { ...base, excludedPaths: ["https://other.example/admin"] },
    { ...base, assetOrigins: ["https://user:pass@assets.example.com"] },
    { ...base, pathPrefix: "/elsewhere" },
  ]) assert.equal(validateTargetScope(input).ok, false, JSON.stringify(input));
});

test("scope validation sends no request to the supplied local target", async (t) => {
  let requests = 0;
  const server = createServer((_request, response) => { requests++; response.end(); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const targetUrl = `http://127.0.0.1:${server.address().port}/`;
  assert.equal(validateTargetScope({ profile: "localhost", reservedPorts: [], targetUrl, authorized: true }).ok, true);
  assert.equal(validateTargetScope({ profile: "localhost", reservedPorts: [], targetUrl, authorized: false }).ok, false);
  assert.equal(requests, 0);
});



test("raw URL authority and encoded paths cannot evade exclusions", () => {
  for (const targetUrl of ["https:/example.com/app/../admin", "https:example.com/app/../admin"]) {
    assert.equal(validateTargetScope({ ...base, targetUrl }).ok, false, targetUrl);
  }
  assert.equal(validateTargetScope({ ...base, targetUrl: "https://example.com/%61dmin", excludedPaths: ["/admin"] }).ok, false);
  assert.equal(validateTargetScope({ ...base, targetUrl: "https://example.com/admin", excludedPaths: ["/%61dmin"] }).ok, false);
  const normalized = validateTargetScope({ ...base, targetUrl: "https://example.com/%61pp", pathPrefix: "/%61pp", excludedPaths: ["/%61pp/private"] });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.scope.targetUrl, "https://example.com/app");
  assert.equal(normalized.scope.pathPrefix, "/app");
  assert.deepEqual(normalized.scope.excludedPaths, ["/app/private"]);
});

test("explicit localhost default ports survive scope round trips", () => {
  for (const [scheme, port] of [["http", 80], ["https", 443]]) {
    const targetUrl = `${scheme}://127.0.0.1:${port}/app`;
    const input = { profile: "localhost", targetUrl, authorized: true, reservedPorts: [] };
    const result = validateTargetScope(input);
    assert.equal(result.ok, true);
    assert.equal(result.scope.origin, `${scheme}://127.0.0.1:${port}`);
    assert.equal(result.scope.targetUrl, targetUrl);
    assert.equal(validateTargetScope({ ...input, targetUrl: result.scope.targetUrl }).ok, true);
    assert.equal(validateTargetScope({ ...input, reservedPorts: [port] }).ok, false);
  }
});
