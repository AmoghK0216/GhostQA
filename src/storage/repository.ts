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
  createRun(projectId: string, creationKey?: string): { readonly ok: true; readonly run: RunRecord } | { readonly ok: false; readonly reason: "project-not-found" | "creation-key-conflict" | "invalid-creation-key" };
  getRun(id: string): RunRecord | null;
  getRunState(id: string): RunState | null;
  transitionRun(id: string, expected: RunState, next: RunState): RunTransitionResult;
  close(): void;
}

export type RunState = "queued" | "running" | "awaiting-sign-in" | "completed" | "cancelled" | "limited" | "failed" | "interrupted";
export type RunTransitionResult = { readonly ok: true; readonly state: RunState } |
  { readonly ok: false; readonly reason: "not-found" | "state-mismatch" | "invalid-transition" };

export interface RunRecord {
  readonly id: string;
  readonly projectId: string;
  readonly state: RunState;
  readonly scope: TargetScope;
  readonly snapshotVersion: 1;
  readonly snapshotHash: string;
}
