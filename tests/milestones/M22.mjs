import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { diagnoseStorage } from "../../dist/storage/doctor.js";

test("doctor verifies SQLite binding, rollback, foreign keys and writes in an isolated store", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m22-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sentinel = join(directory, "existing-data.txt");
  await writeFile(sentinel, "existing synthetic data");
  const result = await diagnoseStorage(directory);
  assert.equal(result.ok, true);
  assert.equal(result.nodeVersion, process.versions.node);
  assert.match(result.sqliteVersion, /^\d+\.\d+\.\d+/);
  assert.deepEqual(result.checks, { binding: true, rollback: true, foreignKeys: true, readWrite: true });
  assert.equal(await readFile(sentinel, "utf8"), "existing synthetic data");
  assert.deepEqual(await readdir(directory), ["existing-data.txt"]);
});

test("doctor rejects an unusable data path without changing existing data", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ghostqa-m22-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sentinel = join(directory, "existing-data.txt");
  await writeFile(sentinel, "existing synthetic data");
  const result = await diagnoseStorage(sentinel);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "data-directory-unavailable");
  assert.equal(await readFile(sentinel, "utf8"), "existing synthetic data");
  assert.deepEqual(await readdir(directory), ["existing-data.txt"]);
});
