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
export type DiscoveryStopReason = "terminal" | "repeat" | "budget" | "model-failure" | "invalid-decision" | "stale-state" | "unknown-control" | "execution-failed" | "observation-failure";
export interface DiscoveryRunResult {
  readonly stopReason: DiscoveryStopReason;
  readonly edges: readonly FixtureTransition[];
  readonly evidence: readonly Evidence[];
  readonly decisions: number;
}

async function requestDecision(planner: DiscoveryPlanner, observation: DiscoveryObservation): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => planner(observation)),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Planner deadline exceeded.")), 60_000); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Sequential fixture discovery. The planner sees observations, never browser handles. */
export async function runFixtureDiscovery(page: Page, planner: DiscoveryPlanner, options: { maxDecisions?: number } = {}): Promise<DiscoveryRunResult> {
  const maxDecisions = options.maxDecisions ?? 8;
  if (!Number.isInteger(maxDecisions) || maxDecisions < 1 || maxDecisions > 8) throw new RangeError("maxDecisions must be an integer from 1 to 8.");
  const edges: FixtureTransition[] = [];
  const evidence: Evidence[] = [];
  const attempted = new Set<string>();
  let decisions = 0;
  let state: DiscoveryState | undefined;
  const result = (stopReason: DiscoveryStopReason): DiscoveryRunResult => ({ stopReason, edges, evidence, decisions });
  try {
    try { state = await captureDiscoveryState(page); } catch { return result("observation-failure"); }
    while (decisions < maxDecisions) {
      const path = new URL(page.url()).pathname;
      let proposal: unknown;
      try {
        decisions += 1;
        proposal = await requestDecision(planner, { stateId: state.stateId, path, controls: state.controls, edges: structuredClone(edges) });
      } catch { return result("model-failure"); }
      const bound = await bindDiscoveryDecision(state, proposal);
      if (!bound.ok) return result(bound.reason);
      if (bound.action.type === "terminal") return result("terminal");
      const key = JSON.stringify([path, state.controls, bound.action.controlId]);
      if (attempted.has(key)) return result("repeat");
      attempted.add(key);
      const transition = await executeFixtureTransition(page, state, proposal);
      if (!transition.ok) return result(transition.reason === "unsupported-decision" ? "invalid-decision" : transition.reason);
      edges.push(transition.edge);
      evidence.push(transition.evidence);
      state = transition.state;
    }
    return result("budget");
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
