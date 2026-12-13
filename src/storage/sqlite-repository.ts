import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { ProjectRepository, RunState, StorageContract } from "./repository.js";
import { validateTargetScope } from "../scope/target-scope.js";

/** Open only a newly created disposable diagnostic database. */
export function openSqliteContract(databasePath: string): StorageContract {
  const database = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
  try {
    const version = database.prepare("SELECT sqlite_version() AS version").get()?.version;
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+/.test(version)) throw new Error("SQLite version unavailable.");
    return {
      sqliteVersion: version,
      verifyContract() {
        database.exec("CREATE TABLE parent (id INTEGER PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE child (parent_id INTEGER NOT NULL REFERENCES parent(id));");
        const foreignKeys = database.prepare("PRAGMA foreign_keys").get()?.foreign_keys;
        if (foreignKeys !== 1) throw new Error("Foreign keys disabled.");
        const value = "binding ' ; DROP TABLE parent; --";
        database.prepare("INSERT INTO parent (id, value) VALUES (?, ?)").run(1, value);
        const stored = database.prepare("SELECT value FROM parent WHERE id = ?").get(1)?.value;
        if (stored !== value) throw new Error("Binding or read/write failed.");
        database.exec("BEGIN IMMEDIATE");
        try {
          database.prepare("INSERT INTO parent (id, value) VALUES (?, ?)").run(2, "rollback");
        } finally { database.exec("ROLLBACK"); }
        if (database.prepare("SELECT id FROM parent WHERE id = ?").get(2) !== undefined) throw new Error("Rollback failed.");
        let foreignKeyRejected = false;
        try { database.prepare("INSERT INTO child (parent_id) VALUES (?)").run(999); }
        catch (error) { foreignKeyRejected = !!error && typeof error === "object" && "errcode" in error && error.errcode === 787; }
        if (!foreignKeyRejected || database.prepare("SELECT parent_id FROM child").get() !== undefined) throw new Error("Foreign key enforcement failed.");
        return { binding: true, rollback: true, foreignKeys: true, readWrite: true };
      },
      close() { database.close(); },
    };
  } catch (error) { database.close(); throw error; }
}

/** Open a durable project store and apply its schema migrations atomically. */
export function openProjectRepository(databasePath: string): ProjectRepository {
  const database = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    database.exec("BEGIN IMMEDIATE");
    try {
      const version = database.prepare("PRAGMA user_version").get()?.user_version;
      if (version !== 0 && version !== 1 && version !== 2 && version !== 3 && version !== 4) throw new Error("Unsupported project database version.");
      if (version === 0) {
        database.exec(`CREATE TABLE projects (
          id TEXT PRIMARY KEY NOT NULL,
          profile TEXT NOT NULL,
          target_url TEXT NOT NULL,
          origin TEXT NOT NULL,
          path_prefix TEXT NOT NULL,
          asset_origins TEXT NOT NULL,
          excluded_paths TEXT NOT NULL,
          authorized INTEGER NOT NULL CHECK (authorized = 1)
        ); PRAGMA user_version = 1;`);
      }
      if (version === 0 || version === 1) {
        database.exec(`CREATE TABLE runs (id TEXT PRIMARY KEY NOT NULL, state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'awaiting-sign-in', 'completed', 'cancelled', 'limited', 'failed', 'interrupted'))); PRAGMA user_version = 2;`);
      }
      if (version !== 3 && version !== 4) {
        database.exec(`CREATE TABLE run_snapshots (run_id TEXT PRIMARY KEY NOT NULL REFERENCES runs(id), project_id TEXT NOT NULL REFERENCES projects(id), scope_json TEXT NOT NULL, snapshot_version INTEGER NOT NULL CHECK (snapshot_version = 1), snapshot_hash TEXT NOT NULL); PRAGMA user_version = 3;`);
      }
      if (version !== 4) {
        database.exec(`CREATE TABLE run_creation_keys (creation_key TEXT PRIMARY KEY NOT NULL, run_id TEXT NOT NULL UNIQUE REFERENCES runs(id), project_id TEXT NOT NULL REFERENCES projects(id)); PRAGMA user_version = 4;`);
      }
      database.exec("COMMIT");
    } catch (error) { database.exec("ROLLBACK"); throw error; }
    const save = database.prepare(`INSERT INTO projects (id, profile, target_url, origin, path_prefix, asset_origins, excluded_paths, authorized)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET profile=excluded.profile, target_url=excluded.target_url, origin=excluded.origin,
        path_prefix=excluded.path_prefix, asset_origins=excluded.asset_origins, excluded_paths=excluded.excluded_paths, authorized=excluded.authorized`);
    const read = database.prepare("SELECT * FROM projects WHERE id = ?");
    const checkId = (id: string) => {
      if (typeof id !== "string" || id.length === 0 || id.length > 200 || id.trim() !== id) throw new Error("Invalid project ID.");
    };
    const transitions: Record<RunState, readonly RunState[]> = {
      queued: ["running", "cancelled", "interrupted"],
      running: ["awaiting-sign-in", "completed", "cancelled", "limited", "failed", "interrupted"],
      "awaiting-sign-in": ["running", "cancelled", "failed", "interrupted"],
      completed: [], cancelled: [], limited: [], failed: [], interrupted: [],
    };
    const readState = database.prepare("SELECT state FROM runs WHERE id = ?");
    const updateState = database.prepare("UPDATE runs SET state = ? WHERE id = ? AND state = ?");
    const getState = (id: string): RunState | null => {
      const state = readState.get(id)?.state;
      if (state === undefined) return null;
      if (typeof state !== "string" || !Object.hasOwn(transitions, state)) throw new Error("Invalid stored run state.");
      return state as RunState;
    };
    const insertRun = database.prepare("INSERT INTO runs (id, state) VALUES (?, 'queued')");
    const insertSnapshot = database.prepare("INSERT INTO run_snapshots (run_id, project_id, scope_json, snapshot_version, snapshot_hash) VALUES (?, ?, ?, 1, ?)");
    const readCreationKey = database.prepare("SELECT run_id, project_id FROM run_creation_keys WHERE creation_key = ?");
    const insertCreationKey = database.prepare("INSERT INTO run_creation_keys (creation_key, run_id, project_id) VALUES (?, ?, ?)");
    const readRun = database.prepare("SELECT runs.state, run_snapshots.* FROM runs JOIN run_snapshots ON runs.id = run_snapshots.run_id WHERE runs.id = ?");
    return {
      createRun(projectId, creationKey) {
        checkId(projectId);
        if (creationKey !== undefined && (typeof creationKey !== "string" || !/^[A-Za-z0-9._~-]{1,200}$/.test(creationKey))) return { ok: false, reason: "invalid-creation-key" };
        database.exec("BEGIN IMMEDIATE");
        try {
          if (creationKey !== undefined) {
            const existing = readCreationKey.get(creationKey);
            if (existing) {
              if (existing.project_id !== projectId) { database.exec("COMMIT"); return { ok: false, reason: "creation-key-conflict" }; }
              if (typeof existing.run_id !== "string") throw new Error("Invalid creation key record.");
              const run = this.getRun(existing.run_id);
              if (!run) throw new Error("Missing run for creation key.");
              database.exec("COMMIT"); return { ok: true, run };
            }
          }
          const scope = this.getProject(projectId);
          if (!scope) { database.exec("COMMIT"); return { ok: false, reason: "project-not-found" }; }
          const id = randomUUID();
          const scopeJson = JSON.stringify(scope);
          const snapshotHash = createHash("sha256").update(scopeJson).digest("hex");
          insertRun.run(id);
          insertSnapshot.run(id, projectId, scopeJson, snapshotHash);
          if (creationKey !== undefined) insertCreationKey.run(creationKey, id, projectId);
          database.exec("COMMIT");
          return { ok: true, run: { id, projectId, state: "queued", scope, snapshotVersion: 1, snapshotHash } };
        } catch (error) { database.exec("ROLLBACK"); throw error; }
      },
      getRun(id) {
        checkId(id);
        const row = readRun.get(id);
        if (!row) return null;
        if (typeof row.project_id !== "string" || typeof row.scope_json !== "string" || row.snapshot_version !== 1 || typeof row.snapshot_hash !== "string" || createHash("sha256").update(row.scope_json).digest("hex") !== row.snapshot_hash) throw new Error("Invalid stored run snapshot.");
        const scope: unknown = JSON.parse(row.scope_json);
        if (!scope || typeof scope !== "object" || Array.isArray(scope)) throw new Error("Invalid stored run snapshot.");
        const state = getState(id);
        if (!state) throw new Error("Invalid stored run state.");
        return { id, projectId: row.project_id, state, scope: scope as import("../scope/target-scope.js").TargetScope, snapshotVersion: 1, snapshotHash: row.snapshot_hash };
      },
      getRunState(id) { checkId(id); return getState(id); },
      transitionRun(id, expected, next) {
        checkId(id);
        database.exec("BEGIN IMMEDIATE");
        try {
          const current = getState(id);
          let result: ReturnType<ProjectRepository["transitionRun"]>;
          if (current === null) result = { ok: false, reason: "not-found" };
          else if (current !== expected) result = { ok: false, reason: "state-mismatch" };
          else if (!transitions[current].includes(next)) result = { ok: false, reason: "invalid-transition" };
          else {
            if (updateState.run(next, id, current).changes !== 1) throw new Error("Run transition lost.");
            result = { ok: true, state: next };
          }
          database.exec("COMMIT");
          return result;
        } catch (error) { database.exec("ROLLBACK"); throw error; }
      },
      saveProject(id, input) {
        checkId(id);
        const result = validateTargetScope(input);
        if (!result.ok) return result;
        const scope = result.scope;
        save.run(id, scope.profile, scope.targetUrl, scope.origin, scope.pathPrefix, JSON.stringify(scope.assetOrigins), JSON.stringify(scope.excludedPaths));
        return result;
      },
      getProject(id) {
        checkId(id);
        const row = read.get(id);
        if (!row) return null;
        if ((row.profile !== "public" && row.profile !== "localhost") || typeof row.target_url !== "string" ||
            typeof row.origin !== "string" || typeof row.path_prefix !== "string" || typeof row.asset_origins !== "string" ||
            typeof row.excluded_paths !== "string" || row.authorized !== 1) throw new Error("Invalid stored project.");
        const assetOrigins: unknown = JSON.parse(row.asset_origins);
        const excludedPaths: unknown = JSON.parse(row.excluded_paths);
        if (!Array.isArray(assetOrigins) || !assetOrigins.every((item) => typeof item === "string") ||
            !Array.isArray(excludedPaths) || !excludedPaths.every((item) => typeof item === "string")) throw new Error("Invalid stored project.");
        return { profile: row.profile, targetUrl: row.target_url, origin: row.origin, pathPrefix: row.path_prefix,
          assetOrigins, excludedPaths, authorized: true };
      },
      close() { database.close(); },
    };
  } catch (error) { database.close(); throw error; }
}
