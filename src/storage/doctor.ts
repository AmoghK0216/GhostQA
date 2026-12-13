import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import type { StorageContract } from "./repository.js";

export type StorageDoctorResult =
  | { readonly ok: true; readonly nodeVersion: string; readonly sqliteVersion: string; readonly checks: ReturnType<StorageContract["verifyContract"]> }
  | { readonly ok: false; readonly nodeVersion: string; readonly reason: "unsupported-runtime" | "data-directory-unavailable" | "sqlite-unavailable" | "contract-failed" | "cleanup-failed" };

/** Verify the bundled runtime in a newly created child directory, never against project data. */
export async function diagnoseStorage(dataDirectory: string): Promise<StorageDoctorResult> {
  const nodeVersion = process.versions.node;
  if (nodeVersion !== "24.22.0") return { ok: false, nodeVersion, reason: "unsupported-runtime" };
  let temporaryDirectory: string;
  try {
    if (typeof dataDirectory !== "string" || dataDirectory.length === 0) throw new Error("Invalid directory.");
    temporaryDirectory = await mkdtemp(join(dataDirectory, ".ghostqa-doctor-"));
  } catch { return { ok: false, nodeVersion, reason: "data-directory-unavailable" }; }
  const databasePath = join(temporaryDirectory, "contract.sqlite");
  let result: StorageDoctorResult;
  let repository: StorageContract | undefined;
  try {
    let open: typeof import("./sqlite-repository.js").openSqliteContract;
    try { ({ openSqliteContract: open } = await import("./sqlite-repository.js")); }
    catch { throw new Error("sqlite-unavailable"); }
    repository = open(databasePath);
    result = { ok: true, nodeVersion, sqliteVersion: repository.sqliteVersion, checks: repository.verifyContract() };
  } catch (error) {
    result = { ok: false, nodeVersion, reason: error instanceof Error && error.message === "sqlite-unavailable" ? "sqlite-unavailable" : "contract-failed" };
  }
  try {
    repository?.close();
    await rm(databasePath, { force: true });
    await rmdir(temporaryDirectory);
  } catch { return { ok: false, nodeVersion, reason: "cleanup-failed" }; }
  return result;
}
