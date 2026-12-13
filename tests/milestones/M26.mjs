import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openProjectRepository } from "../../dist/storage/sqlite-repository.js";

const input = { profile: "public", targetUrl: "https://example.com/app", authorized: true };

test("creation keys persist, retain the original run and reject cross-project reuse", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m26-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "runs.sqlite");
  let repository = openProjectRepository(path);
  repository.saveProject("one", input);
  repository.saveProject("two", input);
  const first = repository.createRun("one", "request-1");
  assert.equal(first.ok, true);
  assert.deepEqual(repository.createRun("one", "request-1").run, first.run);
  assert.notEqual(repository.createRun("one", "request-2").run.id, first.run.id);
  assert.deepEqual(repository.createRun("two", "request-1"), { ok: false, reason: "creation-key-conflict" });
  repository.saveProject("one", { ...input, targetUrl: "https://example.com/changed" });
  repository.close();
  repository = openProjectRepository(path);
  assert.deepEqual(repository.createRun("one", "request-1").run, first.run);
  assert.deepEqual(repository.createRun("two", "request-1"), { ok: false, reason: "creation-key-conflict" });
  repository.close();
});

test("concurrent service requests with one key create one run", { timeout: 20_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m26-service-"));
  const entry = fileURLToPath(new URL("../../dist/server/index.js", import.meta.url));
  const child = spawn(process.execPath, [entry], { env: { ...process.env, GHOSTQA_PORT: "0", GHOSTQA_DATA_DIR: directory }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { const exit = once(child, "exit"); child.kill(); await exit; }
    await rm(directory, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout });
  const [line] = await Promise.race([once(lines, "line"), once(child, "exit").then(([code]) => assert.fail(`Service exited: ${code}`))]);
  lines.close();
  assert.match(line, /^GhostQA is listening at http:\/\/127\.0\.0\.1:\d+\/$/);
  const origin = new URL(line.slice("GhostQA is listening at ".length));
  const headers = { "Content-Type": "application/json", Origin: origin.origin };
  const saved = await fetch(new URL("api/projects/one", origin), { method: "PUT", headers, body: JSON.stringify(input), signal: t.signal });
  assert.equal(saved.status, 200);
  const create = (key) => fetch(new URL("api/projects/one/runs", origin), { method: "POST", headers: { ...headers, "Idempotency-Key": key }, signal: t.signal });
  const responses = await Promise.all(Array.from({ length: 8 }, () => create("concurrent-1")));
  assert.ok(responses.every((response) => response.ok));
  const runs = await Promise.all(responses.map((response) => response.json()));
  assert.ok(runs.every((result) => result.ok && result.run.id === runs[0].run.id));
  const next = await create("concurrent-2");
  assert.ok(next.ok);
  assert.notEqual((await next.json()).run.id, runs[0].run.id);
  const invalid = await create("bad key");
  assert.equal(invalid.status, 400);
  const lock = new DatabaseSync(join(directory, "projects.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  let settled = false;
  const pending = create("locked-request").then((response) => { settled = true; return response; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(settled, false, "request must wait while another process holds the write lock");
  } finally {
    lock.exec("ROLLBACK");
    lock.close();
  }
  const afterLock = await pending;
  assert.ok(afterLock.ok, `locked request returned ${afterLock.status}`);
  const lockedRun = await afterLock.json();
  const retry = await create("locked-request");
  assert.ok(retry.ok);
  assert.equal((await retry.json()).run.id, lockedRun.run.id);
});
