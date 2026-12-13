import { types } from "node:util";

/** A proposal is data only. Binding it to an observed state is a separate step. */
export type DiscoveryDecision =
  | { readonly type: "click"; readonly stateId: string; readonly controlId: string }
  | { readonly type: "terminal"; readonly stateId: string; readonly message: string };

export type DiscoveryDecisionParseResult =
  | { readonly ok: true; readonly decision: DiscoveryDecision }
  | { readonly ok: false; readonly reason: "invalid-decision" };

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && value.trim().length > 0 &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

/** Parse the complete proposal without invoking accessors or executing browser actions. */
export function parseDiscoveryDecision(value: unknown): DiscoveryDecisionParseResult {
  const invalid: DiscoveryDecisionParseResult = { ok: false, reason: "invalid-decision" };
  if (value === null || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) return invalid;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return invalid;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length !== 3 || keys.some((key) => typeof key !== "string")) return invalid;
  const read = (key: string): unknown => {
    const descriptor = descriptors[key];
    return descriptor && descriptor.enumerable && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
  };
  const type = read("type");
  const stateId = read("stateId");
  if (!boundedText(stateId, 128)) return invalid;
  if (type === "click" && keys.includes("controlId")) {
    const controlId = read("controlId");
    if (boundedText(controlId, 128)) return { ok: true, decision: { type, stateId, controlId } };
  }
  if (type === "terminal" && keys.includes("message")) {
    const message = read("message");
    if (boundedText(message, 500)) return { ok: true, decision: { type, stateId, message } };
  }
  return invalid;
}
