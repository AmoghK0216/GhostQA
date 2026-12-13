import { DatabaseSync } from "node:sqlite";
import type { StorageContract } from "./repository.js";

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
