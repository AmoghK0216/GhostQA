import type { Page } from "playwright";
import { bindDiscoveryDecision, captureDiscoveryState, type DiscoveryState } from "./discovery-binding.js";
import { executeFixtureTransition, type FixtureTransition, type FixtureTransitionResult } from "./fixture-transition.js";
import type { FixtureControl } from "./fixture-observation.js";

export interface DiscoveryObservation {
  readonly stateId: string;
  readonly path: string;
  readonly controls: readonly FixtureControl[];
  readonly edges: readonly FixtureTransition[];
}
export type DiscoveryPlanner = (observation: DiscoveryObservation) => Promise<unknown>;
type Evidence = Extract<FixtureTransitionResult, { ok: true }>["evidence"];
export type DiscoveryStopReason = "cancelled" | "terminal" | "repeat" | "budget" | "action-quota" | "model-failure" | "invalid-decision" | "stale-state" | "unknown-control" | "execution-failed" | "observation-failure";
export interface DiscoveryRunResult {
  readonly stopReason: DiscoveryStopReason;
  readonly edges: readonly FixtureTransition[];
  readonly evidence: readonly Evidence[];
  readonly decisions: number;
  readonly actions: number;
}

async function requestDecision(planner: DiscoveryPlanner, observation: DiscoveryObservation, signal?: AbortSignal): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const operation = Promise.resolve().then(() => { signal?.throwIfAborted(); return planner(observation); });
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(new Error("Cancelled."));
        if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
      }),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Planner deadline exceeded.")), 60_000); }),
    ]);
  } catch (error) {
    if (signal?.aborted) {
      let grace: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([operation.catch(() => undefined), new Promise<void>((resolve) => { grace = setTimeout(resolve, 5000); })]); }
      finally { if (grace) clearTimeout(grace); }
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

/** Sequential fixture discovery. The planner sees observations, never browser handles. */
export async function runFixtureDiscovery(page: Page, planner: DiscoveryPlanner, options: { maxDecisions?: number; maxActions?: number; signal?: AbortSignal } = {}): Promise<DiscoveryRunResult> {
  const maxDecisions = options.maxDecisions ?? 8;
  if (!Number.isInteger(maxDecisions) || maxDecisions < 1 || maxDecisions > 8) throw new RangeError("maxDecisions must be an integer from 1 to 8.");
  const maxActions = options.maxActions ?? 8;
  if (!Number.isInteger(maxActions) || maxActions < 0 || maxActions > 8) throw new RangeError("maxActions must be an integer from 0 to 8.");
  const edges: FixtureTransition[] = [];
  const evidence: Evidence[] = [];
  const attempted = new Set<string>();
  let decisions = 0;
  let actions = 0;
  let state: DiscoveryState | undefined;
  const result = (stopReason: DiscoveryStopReason): DiscoveryRunResult => ({ stopReason, edges, evidence, decisions, actions });
  try {
    if (options.signal?.aborted) return result("cancelled");
    try { state = await captureDiscoveryState(page); } catch { return result("observation-failure"); }
    while (decisions < maxDecisions) {
      if (options.signal?.aborted) return result("cancelled");
      const path = new URL(page.url()).pathname;
      let proposal: unknown;
      try {
        decisions += 1;
        proposal = await requestDecision(planner, { stateId: state.stateId, path, controls: state.controls, edges: structuredClone(edges) }, options.signal);
      } catch { return result(options.signal?.aborted ? "cancelled" : "model-failure"); }
      if (options.signal?.aborted) return result("cancelled");
      const bound = await bindDiscoveryDecision(state, proposal);
      if (!bound.ok) return result(bound.reason);
      if (bound.action.type === "terminal") return result("terminal");
      const key = JSON.stringify([path, state.controls, bound.action.controlId]);
      if (attempted.has(key)) return result("repeat");
      if (options.signal?.aborted) return result("cancelled");
      if (actions >= maxActions) return result("action-quota");
      attempted.add(key);
      actions += 1;
      const transition = await executeFixtureTransition(page, state, proposal);
      if (!transition.ok) return result(transition.reason === "unsupported-decision" ? "invalid-decision" : transition.reason);
      edges.push(transition.edge);
      evidence.push(transition.evidence);
      state = transition.state;
    }
    return result(options.signal?.aborted ? "cancelled" : "budget");
  } finally {
    await state?.dispose();
  }
}

/** Deterministic model double for fixture checks. */
export function createScriptedPlanner(script: readonly (unknown | ((observation: DiscoveryObservation) => unknown))[]): DiscoveryPlanner {
  let index = 0;
  return async (observation) => {
    if (index >= script.length) throw new Error("Scripted planner exhausted.");
    const entry = script[index++];
    return typeof entry === "function" ? (entry as (value: DiscoveryObservation) => unknown)(observation) : entry;
  };
}
