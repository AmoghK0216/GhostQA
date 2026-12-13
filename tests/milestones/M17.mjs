import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { captureDiscoveryState } from "../../dist/worker/discovery-binding.js";
import { executeFixtureTransition } from "../../dist/worker/fixture-transition.js";
import { reviewFixtureAssertion, executeFixtureAssertion } from "../../dist/worker/fixture-assertion.js";

test("reviewed observed fixture assertion reports pass, fail and browser error against its check", { timeout: 30_000 }, async (t) => {
  const session = await launchFixtureBrowser("assertion");
  t.after(() => session.close());
  const firstState = await captureDiscoveryState(session.page);
  t.after(() => firstState.dispose());
  const first = await executeFixtureTransition(session.page, firstState, { type: "click", stateId: firstState.stateId, controlId: firstState.controls[0].id });
  assert.equal(first.ok, true);
  t.after(() => first.state.dispose());
  const second = await executeFixtureTransition(session.page, first.state, { type: "click", stateId: first.state.stateId, controlId: first.state.controls[0].id });
  assert.equal(second.ok, true);
  t.after(() => second.state.dispose());
  assert.equal(await session.page.locator("#confirmed-items").textContent(), "2");
  const edges = [first.edge, second.edge], workflowId = "workflow-1", checkId = "check-1";
  const proposal = { schemaVersion: 1, id: checkId, workflowId, evidenceIds: edges.map((edge) => edge.evidenceId),
    steps: edges.map((edge) => ({ type: "click", stateId: edge.source.stateId, controlId: edge.action.controlId })),
    assertion: { type: "fixture-confirmed-items", expected: 2 }, expectation: { source: "fixture-rule", ruleId: "rule-1" } };
  const context = { evidence: edges.map((edge) => ({ id: edge.evidenceId, workflowId, stateId: edge.source.stateId, controlId: edge.action.controlId, destinationStateId: edge.destination.stateId })),
    rules: [{ id: "rule-1", workflowId, expected: 2, terminalStateId: second.edge.destination.stateId }] };
  const review = reviewFixtureAssertion(proposal, context, edges);
  assert.equal(review.ok, true);
  assert.deepEqual(await executeFixtureAssertion(review.reviewed, "healthy"), { status: "pass", checkId, workflowId, expected: 2, actual: 2 });
  assert.deepEqual(await executeFixtureAssertion(review.reviewed, "defective"), { status: "fail", checkId, workflowId, expected: 2, actual: 1 });
  assert.deepEqual(await executeFixtureAssertion(review.reviewed, "browser-abort"), { status: "execution-error", checkId, workflowId, expected: 2 });
  const invalid = reviewFixtureAssertion({ ...proposal, evidenceIds: ["unknown"] }, context, edges);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid-proposal");
  const unrelated = reviewFixtureAssertion(proposal, context, [first.edge]);
  assert.equal(unrelated.ok, false);
  assert.equal(unrelated.reason, "unsupported-workflow");
});

test("execution requires the opaque reviewed check", async () => {
  await assert.rejects(() => executeFixtureAssertion({ checkId: "check-1" }, "healthy"), /reviewed fixture assertion/i);
});
