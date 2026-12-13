import { types } from "node:util";

export interface FunctionalProposal {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly workflowId: string;
  readonly evidenceIds: readonly string[];
  readonly steps: readonly { readonly type: "click"; readonly stateId: string; readonly controlId: string }[];
  readonly assertion: { readonly type: "fixture-confirmed-items"; readonly expected: number };
  readonly expectation: { readonly source: "fixture-rule"; readonly ruleId: string };
}
export interface FunctionalValidationContext {
  readonly evidence: readonly { readonly id: string; readonly workflowId: string; readonly stateId: string; readonly controlId: string; readonly destinationStateId: string }[];
  /** Trusted fixture catalog binds each rule to the observed state where its assertion applies. Never accept this binding from a model proposal. */
  readonly rules: readonly { readonly id: string; readonly workflowId: string; readonly expected: number; readonly terminalStateId: string }[];
}
export type FunctionalValidationResult =
  | { readonly executable: true; readonly proposal: FunctionalProposal }
  | { readonly executable: false; readonly reason: "invalid-proposal" | "unsupported-assertion" | "inferred-expectation" | "missing-evidence" | "unknown-evidence" | "evidence-mismatch" | "unsupported-expectation" | "expectation-mismatch" };

// Read only own data properties into a bounded snapshot. Reject proxies and accessors.
function snapshot(value: unknown, depth = 0): unknown {
  if (depth > 8) throw new Error("Too deep");
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value !== "object" || types.isProxy(value)) throw new Error("Invalid value");
  const array = Array.isArray(value);
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error("Invalid object");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length > 32 || keys.some((key) => typeof key !== "string")) throw new Error("Too many properties");
  if (array) {
    const length = descriptors.length?.value;
    if (!Number.isInteger(length) || length < 0 || length > 8 || keys.length !== length + 1) throw new Error("Invalid array");
    return Array.from({ length }, (_, index) => {
      const descriptor = descriptors[String(index)];
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) throw new Error("Invalid array item");
      return snapshot(descriptor.value, depth + 1);
    });
  }
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of keys as string[]) {
    const descriptor = descriptors[key];
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) throw new Error("Invalid property");
    copy[key] = snapshot(descriptor.value, depth + 1);
  }
  return copy;
}
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
function exact(value: Record<string, unknown>, keys: readonly string[]): boolean { return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }
function text(value: unknown): value is string { return typeof value === "string" && value.length <= 128 && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value); }

/** Validate against trusted local evidence and rule catalogs; no browser action occurs. */
export function validateFunctionalProposal(value: unknown, context: FunctionalValidationContext): FunctionalValidationResult {
  const fail = (reason: Extract<FunctionalValidationResult, { executable: false }>["reason"]): FunctionalValidationResult => ({ executable: false, reason });
  let data: unknown;
  try { data = snapshot(value); } catch { return fail("invalid-proposal"); }
  if (!object(data) || !exact(data, ["schemaVersion", "id", "workflowId", "evidenceIds", "steps", "assertion", "expectation"]) ||
      data.schemaVersion !== 1 || !text(data.id) || !text(data.workflowId) || !object(data.assertion) || !object(data.expectation)) return fail("invalid-proposal");
  if (data.assertion.type !== "fixture-confirmed-items") return fail("unsupported-assertion");
  if (data.expectation.source === "inferred") return fail("inferred-expectation");
  if (data.expectation.source !== "fixture-rule") return fail("unsupported-expectation");
  if (!exact(data.assertion, ["type", "expected"]) || !Number.isSafeInteger(data.assertion.expected) || (data.assertion.expected as number) < 0 || (data.assertion.expected as number) > 1000 ||
      !exact(data.expectation, ["source", "ruleId"]) || !text(data.expectation.ruleId)) return fail("invalid-proposal");
  if (!Array.isArray(data.evidenceIds) || data.evidenceIds.length === 0) return fail("missing-evidence");
  if (data.evidenceIds.length > 8 || !data.evidenceIds.every(text) || new Set(data.evidenceIds).size !== data.evidenceIds.length) return fail("invalid-proposal");
  if (!Array.isArray(data.steps) || data.steps.length === 0 || data.steps.length > 8 || !data.steps.every((step) => object(step) && exact(step, ["type", "stateId", "controlId"]) && step.type === "click" && text(step.stateId) && text(step.controlId))) return fail("invalid-proposal");
  const evidenceIds = data.evidenceIds;
  if (evidenceIds.length !== data.steps.length) return fail("evidence-mismatch");
  let previousDestination: string | undefined;
  for (let index = 0; index < evidenceIds.length; index += 1) {
    const matches = context.evidence.filter((item) => item.id === evidenceIds[index] && item.workflowId === data.workflowId);
    if (matches.length !== 1) return fail("unknown-evidence");
    const step = data.steps[index] as { stateId: string; controlId: string };
    if (matches[0].stateId !== step.stateId || matches[0].controlId !== step.controlId ||
        (previousDestination !== undefined && previousDestination !== matches[0].stateId) || !text(matches[0].destinationStateId)) return fail("evidence-mismatch");
    previousDestination = matches[0].destinationStateId;
  }
  const ruleId = data.expectation.ruleId;
  const rules = context.rules.filter((rule) => rule.id === ruleId && rule.workflowId === data.workflowId);
  if (rules.length !== 1) return fail("unsupported-expectation");
  if (!text(rules[0].terminalStateId) || rules[0].terminalStateId !== previousDestination) return fail("evidence-mismatch");
  if (rules[0].expected !== data.assertion.expected) return fail("expectation-mismatch");
  return { executable: true, proposal: data as unknown as FunctionalProposal };
}
