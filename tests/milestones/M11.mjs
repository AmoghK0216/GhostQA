import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { runFixtureDiscovery } from "../../dist/worker/discovery-loop.js";

const clickFirst = ({ stateId, controls }) => ({ type: "click", stateId, controlId: controls[0].id });

test("the loop discovers the revealed second step and stops on a terminal decision", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const observations = [];
  const result = await runFixtureDiscovery(session.page, async (observation) => {
    observations.push(observation);
    return observation.controls.length ? clickFirst(observation) : { type: "terminal", stateId: observation.stateId, message: "Done" };
  });
  assert.equal(result.stopReason, "terminal");
  assert.equal(result.edges.length, 2);
  assert.deepEqual(result.edges.map((edge) => edge.destination.path), ["/workspace", "/summary"]);
  assert.equal(result.evidence.length, 2);
  assert.ok(result.edges.every((edge) => result.evidence.some(({ id }) => id === edge.evidenceId)));
  assert.equal(observations[1].controls[0].label, "View summary");
});

test("the loop stops a repeated action and keeps its completed edge", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  await session.page.setContent("<button>Stay here</button>");
  const result = await runFixtureDiscovery(session.page, async (observation) => clickFirst(observation));
  assert.equal(result.stopReason, "repeat");
  assert.equal(result.edges.length, 1);
  assert.equal(result.evidence.length, 1);
});

test("changed control labels permit another action before an unchanged repeat stops", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  await session.page.setContent('<button onclick="this.textContent = \'Second\'">First</button>');
  const result = await runFixtureDiscovery(session.page, async (observation) => clickFirst(observation));
  assert.equal(result.stopReason, "repeat");
  assert.equal(result.edges.length, 2);
  assert.equal(result.edges[0].source.controls[0].label, "First");
  assert.equal(result.edges[0].destination.controls[0].label, "Second");
  assert.equal(result.edges[1].source.controls[0].label, "Second");
});

test("budget and planner failure preserve completed transitions", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const budget = await runFixtureDiscovery(session.page, async (observation) => clickFirst(observation), { maxDecisions: 1 });
  assert.equal(budget.stopReason, "budget");
  assert.equal(budget.edges.length, 1);
  assert.equal(budget.edges[0].destination.path, "/workspace");
  await session.page.goto(session.origin);
  let calls = 0;
  const failure = await runFixtureDiscovery(session.page, async (observation) => {
    if (++calls === 2) throw new Error("synthetic model failure");
    return clickFirst(observation);
  });
  assert.equal(failure.stopReason, "model-failure");
  assert.equal(failure.edges.length, 1);
  assert.equal(failure.evidence.length, 1);
  assert.equal(failure.edges[0].destination.path, "/workspace");
  assert.equal(calls, 2);
});
