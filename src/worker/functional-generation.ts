import type { FixtureTransition } from "./fixture-transition.js";
import { validateFunctionalProposal, type FunctionalValidationContext, type FunctionalValidationResult } from "./functional-proposal.js";

export interface FunctionalGenerationInput {
  readonly workflowId: string;
  readonly edges: readonly FixtureTransition[];
  readonly rules: FunctionalValidationContext["rules"];
}
export interface FunctionalPlannerInput {
  readonly workflowId: string;
  readonly edges: readonly { readonly evidenceId: string; readonly stateId: string; readonly controlId: string; readonly destinationStateId: string }[];
  readonly rules: readonly { readonly id: string; readonly expected: number; readonly terminalStateId: string }[];
}
export type FunctionalPlanner = (input: FunctionalPlannerInput) => Promise<unknown>;
export type FunctionalGenerationResult =
  | { readonly ok: true; readonly validation: FunctionalValidationResult }
  | { readonly ok: false; readonly reason: "invalid-input" | "model-failure" };

const validText = (value: unknown): value is string => typeof value === "string" && value.length <= 128 && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value);

/** Produce a proposal only; review and execution are separate operations. */
export async function generateFunctionalProposal(input: FunctionalGenerationInput, planner: FunctionalPlanner): Promise<FunctionalGenerationResult> {
  let projected: FunctionalPlannerInput;
  let context: FunctionalValidationContext;
  try {
    if (!validText(input.workflowId) || !Array.isArray(input.edges) || input.edges.length < 1 || input.edges.length > 8 ||
        !Array.isArray(input.rules) || input.rules.length < 1 || input.rules.length > 8) throw new Error();
    const edges = input.edges.map((edge) => ({ evidenceId: edge.evidenceId, stateId: edge.source.stateId, controlId: edge.action.controlId, destinationStateId: edge.destination.stateId }));
    if (edges.some((edge, index) => !validText(edge.evidenceId) || !validText(edge.stateId) || !validText(edge.controlId) || !validText(edge.destinationStateId) ||
      (index > 0 && edges[index - 1].destinationStateId !== edge.stateId)) || new Set(edges.map((edge) => edge.evidenceId)).size !== edges.length) throw new Error();
    const rules = input.rules.map((rule) => {
      if (rule.workflowId !== input.workflowId || !validText(rule.id) || !validText(rule.terminalStateId) || !Number.isSafeInteger(rule.expected) || rule.expected < 0 || rule.expected > 1000) throw new Error();
      return { id: rule.id, expected: rule.expected, terminalStateId: rule.terminalStateId };
    });
    if (new Set(rules.map((rule) => rule.id)).size !== rules.length) throw new Error();
    projected = { workflowId: input.workflowId, edges, rules };
    if (Buffer.byteLength(JSON.stringify(projected), "utf8") > 6000) throw new Error();
    context = { evidence: edges.map((edge) => ({ id: edge.evidenceId, workflowId: input.workflowId, stateId: edge.stateId, controlId: edge.controlId, destinationStateId: edge.destinationStateId })), rules: rules.map((rule) => ({ ...rule, workflowId: input.workflowId })) };
  } catch { return { ok: false, reason: "invalid-input" }; }
  try {
    const proposal = await planner(structuredClone(projected));
    return { ok: true, validation: validateFunctionalProposal(proposal, context) };
  } catch { return { ok: false, reason: "model-failure" }; }
}
