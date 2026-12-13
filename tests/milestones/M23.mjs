import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openProjectRepository } from "../../dist/storage/sqlite-repository.js";

const input = { profile: "public", targetUrl: "HTTPS://EXAMPLE.COM:443/app", authorized: true, pathPrefix: "/app", assetOrigins: ["https://assets.example.com"], excludedPaths: ["/app/admin"] };

async function databasePath(t) {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m23-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, "projects.sqlite");
}

test("project settings survive reopen and rejected edits leave the saved version intact", async (t) => {
  const path = await databasePath(t);
  let repository = openProjectRepository(path);
  assert.equal(repository.getProject("missing"), null);
  const saved = repository.saveProject("project-1", input);
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.scope, { profile: "public", targetUrl: "https://example.com/app", origin: "https://example.com", pathPrefix: "/app", assetOrigins: ["https://assets.example.com"], excludedPaths: ["/app/admin"], authorized: true });
  repository.close();

  repository = openProjectRepository(path);
  assert.deepEqual(repository.getProject("project-1"), saved.scope);
  assert.equal(repository.saveProject("project-1", { ...input, authorized: false }).ok, false);
  assert.equal(repository.saveProject("project-1", { ...input, excludedPaths: ["/app"] }).ok, false);
  assert.equal(repository.saveProject("new-project", { ...input, authorized: false }).ok, false);
  assert.equal(repository.getProject("new-project"), null);
  repository.close();

  repository = openProjectRepository(path);
  assert.deepEqual(repository.getProject("project-1"), saved.scope);
  repository.close();
});

test("a version-zero database is migrated and reopening preserves unrelated existing data", async (t) => {
  const path = await databasePath(t);
  const database = new DatabaseSync(path);
  database.exec("CREATE TABLE sentinel (value TEXT NOT NULL); INSERT INTO sentinel VALUES ('keep me'); PRAGMA user_version = 0;");
  database.close();
  const repository = openProjectRepository(path);
  assert.equal(repository.saveProject("project-1", input).ok, true);
  repository.close();
  const reopened = new DatabaseSync(path);
  assert.ok(reopened.prepare("PRAGMA user_version").get().user_version > 0);
  assert.equal(reopened.prepare("SELECT value FROM sentinel").get().value, "keep me");
  reopened.close();
  const migrated = openProjectRepository(path);
  assert.equal(migrated.getProject("project-1").targetUrl, "https://example.com/app");
  migrated.close();
});

test("service saves settings across process restarts and rejects invalid edits", { timeout: 20_000 }, async (t) => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { createInterface } = await import("node:readline");
  const { fileURLToPath } = await import("node:url");
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m23-service-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../../dist/server/index.js", import.meta.url));
  let child;
  t.after(async () => { if (child && child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; } });
  async function start() {
    child = spawn(process.execPath, [entry], { env: { ...process.env, GHOSTQA_PORT: "0", GHOSTQA_DATA_DIR: directory }, stdio: ["ignore", "pipe", "pipe"] });
    const lines = createInterface({ input: child.stdout });
    const [line] = await Promise.race([once(lines, "line"), once(child, "exit").then(([code]) => assert.fail(`Service exited before startup: ${code}`))]);
    lines.close();
    assert.match(line, /^GhostQA is listening at http:\/\/127\.0\.0\.1:\d+\/$/);
    return new URL(line.slice("GhostQA is listening at ".length));
  }
  async function stop() { const exited = once(child, "exit"); child.kill(); await exited; child = undefined; }
  async function write(origin, value) {
    return fetch(new URL("api/projects/project-1", origin), { method: "PUT", headers: { "Content-Type": "application/json", Origin: origin.origin }, body: JSON.stringify(value), signal: t.signal });
  }
  async function read(origin) { return fetch(new URL("api/projects/project-1", origin), { signal: t.signal }); }
  let origin = await start();
  const saved = await write(origin, input);
  assert.equal(saved.status, 200);
  const result = await saved.json();
  assert.equal(result.ok, true);
  await stop();
  origin = await start();
  let response = await read(origin);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), result.scope);
  const rejected = await write(origin, { ...input, authorized: false });
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).ok, false);
  await stop();
  origin = await start();
  response = await read(origin);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), result.scope);
  const { request } = await import("node:http");
  const international = { ...input, targetUrl: "https://bücher.example/app" };
  const body = Buffer.from(JSON.stringify(international));
  const split = body.indexOf(Buffer.from("ü")) + 1;
  assert.ok(split > 1);
  const streamed = await new Promise((resolve, reject) => {
    const req = request(new URL("api/projects/international", origin), {
      method: "PUT", headers: { "Content-Type": "application/json", Origin: origin.origin },
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.write(body.subarray(0, split));
    setTimeout(() => req.end(body.subarray(split)), 30);
  });
  assert.equal(streamed.status, 200);
  assert.equal(streamed.body.ok, true);
  assert.equal(streamed.body.scope.targetUrl, "https://xn--bcher-kva.example/app");
  const internationalRead = await fetch(new URL("api/projects/international", origin), { signal: t.signal });
  assert.deepEqual(await internationalRead.json(), streamed.body.scope);
  await stop();
});
