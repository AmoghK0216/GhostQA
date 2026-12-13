import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { captureDiscoveryState } from "../../dist/worker/discovery-binding.js";
import { executeFixtureTransition } from "../../dist/worker/fixture-transition.js";
import { generateFunctionalProposal } from "../../dist/worker/functional-generation.js";

test("observed workflow evidence reaches planning and proposals remain subject to validation", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser("assertion");
  t.after(() => session.close());
  const state = await captureDiscoveryState(session.page);
  t.after(() => state.dispose());
  const transition = await executeFixtureTransition(session.page, state, { type: "click", stateId: state.stateId, controlId: state.controls[0].id });
  assert.equal(transition.ok, true);
  t.after(() => transition.state.dispose());
  assert.equal(new URL(session.page.url()).pathname, "/assertion");
  assert.equal(await session.page.locator("#confirmed-items").count(), 1);
  const workflowId = "workflow-1";
  const input = { workflowId, edges: [transition.edge], rules: [{ id: "rule-1", workflowId, expected: 0, terminalStateId: transition.edge.destination.stateId }] };
  let projected;
  const makeProposal = (observation) => ({ schemaVersion: 1, id: "check-1", workflowId,
    evidenceIds: [observation.edges[0].evidenceId],
    steps: [{ type: "click", stateId: observation.edges[0].stateId, controlId: observation.edges[0].controlId }],
    assertion: { type: "fixture-confirmed-items", expected: 0 }, expectation: { source: "fixture-rule", ruleId: "rule-1" } });
  const before = session.page.url();
  const result = await generateFunctionalProposal(input, async (observation) => { projected = observation; return makeProposal(observation); });
  assert.equal(result.ok, true);
  assert.equal(result.validation.executable, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.validation.proposal)), makeProposal(projected));
  assert.equal(projected.edges[0].evidenceId, transition.edge.evidenceId);
  assert.equal(projected.edges[0].destinationStateId, transition.edge.destination.stateId);
  assert.equal(JSON.stringify(projected).includes("/assertion"), false);
  assert.equal(session.page.url(), before);
  const invalid = await generateFunctionalProposal(input, async (observation) => ({ ...makeProposal(observation), evidenceIds: ["unknown"] }));
  assert.equal(invalid.ok, true);
  assert.deepEqual(invalid.validation, { executable: false, reason: "unknown-evidence" });
  const wrongTerminal = await generateFunctionalProposal({ ...input, rules: [{ ...input.rules[0], terminalStateId: "unreached-assertion-state" }] }, async (observation) => makeProposal(observation));
  assert.equal(wrongTerminal.ok, true);
  assert.equal(wrongTerminal.validation.executable, false);
  const inferred = await generateFunctionalProposal(input, async (observation) => ({ ...makeProposal(observation), expectation: { source: "inferred", ruleId: "rule-1" } }));
  assert.equal(inferred.ok, true);
  assert.equal(inferred.validation.executable, false);
  assert.equal(inferred.validation.reason, "inferred-expectation");
  assert.equal(session.page.url(), before);
});

test("invalid inputs and planner failure cannot yield an executable proposal", async () => {
  let calls = 0;
  const invalid = await generateFunctionalProposal({ workflowId: "workflow-1", edges: [], rules: [] }, async () => { calls++; });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid-input");
  assert.equal(calls, 0);
});

test("local model adapter sends bounded observations and validates its reply", { timeout: 20_000 }, async (t) => {
  const { once } = await import("node:events");
  const { createServer } = await import("node:http");
  const { generateOllamaFunctionalProposal } = await import("../../dist/model/ollama-functional.js");
  const model = "fixture:latest", digest = "a".repeat(64), calls = [];
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/tags") return response.end(JSON.stringify({ models: [{ name: model, digest }] }));
    let body = "";
    for await (const chunk of request) body += chunk;
    const call = JSON.parse(body); calls.push(call);
    if (calls.length === 1) return response.end(JSON.stringify({ model, done: true, message: { content: '{"ready":true}' } }));
    const observation = JSON.parse(call.messages.at(-1).content);
    const edge = observation.edges[0];
    const proposal = { schemaVersion: 1, id: "check-1", workflowId: observation.workflowId, evidenceIds: [edge.evidenceId],
      steps: [{ type: "click", stateId: edge.stateId, controlId: edge.controlId }],
      assertion: { type: "fixture-confirmed-items", expected: 2 }, expectation: { source: "fixture-rule", ruleId: "rule-1" } };
    response.end(JSON.stringify({ model, done: true, message: { content: JSON.stringify(proposal) } }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const input = { workflowId: "workflow-1", edges: [{ evidenceId: "edge-1", source: { stateId: "state-1", path: "/private-canary" }, destination: { stateId: "state-2" }, action: { controlId: "control-1" } }], rules: [{ id: "rule-1", workflowId: "workflow-1", expected: 2, terminalStateId: "state-2" }] };
  const result = await generateOllamaFunctionalProposal(input, { baseUrl: `http://127.0.0.1:${server.address().port}`, model, expectedDigest: digest });
  assert.equal(result.ready, true);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.validation.executable, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].stream, false);
  assert.equal(calls[1].think, false);
  assert.ok(calls[1].options.num_predict <= 512);
  assert.equal(JSON.stringify(calls[1]).includes("private-canary"), false);
});
