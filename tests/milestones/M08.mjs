import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDiscoveryDecision } from "../../dist/worker/discovery-decision.js";

test("click and terminal decisions parse without executing anything", () => {
  const click = { type: "click", stateId: "state-1", controlId: "control-0" };
  const terminal = { type: "terminal", stateId: "state-1", message: "Finished discovery" };
  assert.deepEqual(parseDiscoveryDecision(click), { ok: true, decision: click });
  assert.deepEqual(parseDiscoveryDecision(terminal), { ok: true, decision: terminal });
});

test("unsupported actions, unknown fields, and malformed or unbounded values fail", () => {
  const invalid = [
    { type: "javascript", stateId: "state-1", script: "globalThis.executed = true" },
    { type: "click", stateId: "state-1", controlId: "control-0", script: "alert(1)" },
    { type: "click", stateId: "state-1" },
    { type: "click", stateId: " ", controlId: "control-0" },
    { type: "click", stateId: "x".repeat(129), controlId: "control-0" },
    { type: "terminal", stateId: "state-1", message: "x".repeat(501) },
    { type: "terminal", stateId: "state-1", message: "  " },
    null, [], "click",
  ];
  for (const value of invalid) {
    assert.deepEqual(parseDiscoveryDecision(value), { ok: false, reason: "invalid-decision" });
  }
});

test("accessor properties are rejected without invoking them", () => {
  let reads = 0;
  const changing = { type: "click", stateId: "state-1" };
  Object.defineProperty(changing, "controlId", { enumerable: true, get() {
    reads += 1;
    return reads === 1 ? "control-0" : 42;
  } });
  assert.deepEqual(parseDiscoveryDecision(changing), { ok: false, reason: "invalid-decision" });
  const throwing = { type: "terminal", stateId: "state-1" };
  Object.defineProperty(throwing, "message", { enumerable: true, get() { throw new Error("getter invoked"); } });
  assert.deepEqual(parseDiscoveryDecision(throwing), { ok: false, reason: "invalid-decision" });
  assert.equal(reads, 0);
});

test("accepted decisions are independent typed snapshots", () => {
  const input = { type: "click", stateId: "state-1", controlId: "control-0" };
  const result = parseDiscoveryDecision(input);
  assert.equal(result.ok, true);
  input.controlId = 42;
  assert.deepEqual(result.decision, { type: "click", stateId: "state-1", controlId: "control-0" });
});
