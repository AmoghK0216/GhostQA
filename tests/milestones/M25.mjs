import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openProjectRepository } from "../../dist/storage/sqlite-repository.js";

const initial = { profile: "public", targetUrl: "https://example.com/app", authorized: true, pathPrefix: "/app", assetOrigins: ["https://assets.example.com"], excludedPaths: ["/app/admin"] };

test("run retains its creation scope after project edit and repository reopen", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m25-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "runs.sqlite");
  let repository = openProjectRepository(path);
  assert.deepEqual(repository.createRun("missing"), { ok: false, reason: "project-not-found" });
  assert.equal(repository.getRun("missing"), null);
  assert.equal(repository.saveProject("project-1", { ...initial, authorized: false }).ok, false);
  assert.deepEqual(repository.createRun("project-1"), { ok: false, reason: "project-not-found" });
  const saved = repository.saveProject("project-1", initial);
  assert.equal(saved.ok, true);
  const created = repository.createRun("project-1");
  assert.equal(created.ok, true);
  assert.equal(created.run.projectId, "project-1");
  assert.equal(created.run.state, "queued");
  assert.equal(created.run.snapshotVersion, 1);
  assert.ok(created.run.id);
  assert.ok(created.run.snapshotHash);
  assert.deepEqual(created.run.scope, saved.scope);
  assert.equal(repository.saveProject("project-1", { ...initial, targetUrl: "https://example.com/new", pathPrefix: "/new", excludedPaths: [] }).ok, true);
  repository.close();
  repository = openProjectRepository(path);
  assert.equal(repository.getProject("project-1").targetUrl, "https://example.com/new");
  assert.deepEqual(repository.getRun(created.run.id), created.run);
  repository.close();
});

test("migration from version two preserves existing project and run state", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m25-migrate-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "runs.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, profile TEXT NOT NULL, target_url TEXT NOT NULL, origin TEXT NOT NULL, path_prefix TEXT NOT NULL, asset_origins TEXT NOT NULL, excluded_paths TEXT NOT NULL, authorized INTEGER NOT NULL CHECK (authorized = 1));
    CREATE TABLE runs (id TEXT PRIMARY KEY NOT NULL, state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'awaiting-sign-in', 'completed', 'cancelled', 'limited', 'failed', 'interrupted')));
    INSERT INTO projects VALUES ('old-project', 'public', 'https://example.com/app', 'https://example.com', '/app', '[]', '[]', 1);
    INSERT INTO runs VALUES ('old-run', 'running'); PRAGMA user_version = 2;`);
  db.close();
  const repository = openProjectRepository(path);
  assert.equal(repository.getRunState("old-run"), "running");
  assert.equal(repository.getProject("old-project").targetUrl, "https://example.com/app");
  const created = repository.createRun("old-project");
  assert.equal(created.ok, true);
  assert.equal(created.run.scope.targetUrl, "https://example.com/app");
  repository.close();
  const check = new DatabaseSync(path);
  assert.equal(check.prepare("PRAGMA user_version").get().user_version, 3);
  check.close();
});
