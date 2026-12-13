import type { TargetScope, TargetScopeInput, TargetScopeResult } from "../scope/target-scope.js";

/** Narrow diagnostic repository contract; project persistence is introduced separately. */
export interface StorageContract {
  readonly sqliteVersion: string;
  verifyContract(): { readonly binding: true; readonly rollback: true; readonly foreignKeys: true; readonly readWrite: true };
  close(): void;
}

export interface ProjectRepository {
  saveProject(id: string, input: TargetScopeInput): TargetScopeResult;
  getProject(id: string): TargetScope | null;
  close(): void;
}
