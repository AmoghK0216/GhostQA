import assert from "node:assert/strict";
import { test } from "node:test";
import { validateFunctionalProposal } from "../../dist/worker/functional-proposal.js";

const proposal = () => ({ schemaVersion: 1, id: "check-1", workflowId: "workflow-1", evidenceIds: ["edge-1"],
  steps: [{ type: "click", stateId: "state-1", controlId: "control-0" }],
  assertion: { type: "fixture-confirmed-items", expected: 2 }, expectation: { source: "fixture-rule", ruleId: "rule-1" } });
const context = { evidence: [{ id: "edge-1", workflowId: "workflow-1", stateId: "state-1", controlId: "control-0", destinationStateId: "state-2" }], rules: [{ id: "rule-1", workflowId: "workflow-1", expected: 2, terminalStateId: "state-2" }] };

test("a supported evidence-backed fixture rule is executable", () => {
  const input = proposal();
  const result = validateFunctionalProposal(input, context);
  assert.equal(result.executable, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.proposal)), input);
});

test("steps and rules must match the cited workflow evidence", () => {
  const forged = proposal();
  forged.steps[0].controlId = "forged-control";
  assert.deepEqual(validateFunctionalProposal(forged, context), { executable: false, reason: "evidence-mismatch" });
  const wrongState = proposal();
  wrongState.steps[0].stateId = "other-state";
  assert.deepEqual(validateFunctionalProposal(wrongState, context), { executable: false, reason: "evidence-mismatch" });
  const crossWorkflow = { ...context, rules: [{ id: "rule-1", workflowId: "another-workflow", expected: 2, terminalStateId: "state-2" }] };
  assert.deepEqual(validateFunctionalProposal(proposal(), crossWorkflow), { executable: false, reason: "unsupported-expectation" });
  const twoEdges = { ...context, rules: [{ ...context.rules[0], terminalStateId: "state-3" }], evidence: [...context.evidence, { id: "edge-2", workflowId: "workflow-1", stateId: "state-2", controlId: "control-1", destinationStateId: "state-3" }] };
  const reordered = proposal();
  reordered.evidenceIds = ["edge-2", "edge-1"];
  reordered.steps.push({ type: "click", stateId: "state-2", controlId: "control-1" });
  assert.deepEqual(validateFunctionalProposal(reordered, twoEdges), { executable: false, reason: "evidence-mismatch" });
  const contiguous = proposal();
  contiguous.evidenceIds.push("edge-2");
  contiguous.steps.push({ type: "click", stateId: "state-2", controlId: "control-1" });
  assert.equal(validateFunctionalProposal(contiguous, twoEdges).executable, true);
  contiguous.evidenceIds.reverse();
  contiguous.steps.reverse();
  assert.deepEqual(validateFunctionalProposal(contiguous, twoEdges), { executable: false, reason: "evidence-mismatch" });
});

test("unsupported assertions and inferred or unsupported expectations retain explicit reasons", () => {
  const unsupported = proposal();
  unsupported.assertion = { type: "javascript", expected: 2 };
  assert.deepEqual(validateFunctionalProposal(unsupported, context), { executable: false, reason: "unsupported-assertion" });
  const inferred = proposal();
  inferred.expectation = { source: "inferred", ruleId: "rule-1" };
  assert.deepEqual(validateFunctionalProposal(inferred, context), { executable: false, reason: "inferred-expectation" });
  const unknownRule = proposal();
  unknownRule.expectation.ruleId = "unknown";
  assert.deepEqual(validateFunctionalProposal(unknownRule, context), { executable: false, reason: "unsupported-expectation" });
  const mismatch = proposal();
  mismatch.assertion.expected = 3;
  assert.deepEqual(validateFunctionalProposal(mismatch, context), { executable: false, reason: "expectation-mismatch" });
});

test("missing and unrelated evidence, oversized inputs and executable payloads are blocked", () => {
  const missing = proposal();
  missing.evidenceIds = [];
  assert.deepEqual(validateFunctionalProposal(missing, context), { executable: false, reason: "missing-evidence" });
  const unknown = proposal();
  unknown.evidenceIds = ["other"];
  assert.deepEqual(validateFunctionalProposal(unknown, context), { executable: false, reason: "unknown-evidence" });
  const wrongWorkflow = proposal();
  wrongWorkflow.workflowId = "another-workflow";
  assert.equal(validateFunctionalProposal(wrongWorkflow, context).executable, false);
  const oversized = proposal();
  oversized.steps = Array.from({ length: 9 }, () => ({ type: "click", stateId: "s", controlId: "c" }));
  assert.equal(validateFunctionalProposal(oversized, context).executable, false);
  const unsafe = proposal();
  unsafe.steps[0] = { type: "javascript", script: "throw Error()" };
  assert.equal(validateFunctionalProposal(unsafe, context).executable, false);
});



test("a partial cited path cannot satisfy a rule bound to its later assertion state", () => {
  const evidence = [
    { id: "edge-1", workflowId: "workflow-1", stateId: "state-1", controlId: "control-0", destinationStateId: "state-2" },
    { id: "edge-2", workflowId: "workflow-1", stateId: "state-2", controlId: "control-1", destinationStateId: "state-3" },
  ];
  const context = { evidence, rules: [{ id: "rule-1", workflowId: "workflow-1", expected: 2, terminalStateId: "state-3" }] };
  const partial = proposal();
  assert.equal(validateFunctionalProposal(partial, context).executable, false);
  const full = proposal();
  full.evidenceIds.push("edge-2");
  full.steps.push({ type: "click", stateId: "state-2", controlId: "control-1" });
  assert.equal(validateFunctionalProposal(full, context).executable, true);
});
