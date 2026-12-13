import { launchFixtureBrowser } from "./fixture-browser.js";
import { captureDiscoveryState } from "./discovery-binding.js";
import { executeFixtureTransition, type FixtureTransition } from "./fixture-transition.js";
import { validateFunctionalProposal, type FunctionalProposal, type FunctionalValidationContext } from "./functional-proposal.js";

export interface ReviewedFixtureAssertion { readonly checkId: string }
type ReviewedData = { readonly proposal: FunctionalProposal; readonly controls: readonly string[] };
const reviews = new WeakMap<ReviewedFixtureAssertion, ReviewedData>();

/** Explicit review admission: the trusted evidence must describe the supported fixture operation. */
export function reviewFixtureAssertion(proposal: unknown, context: FunctionalValidationContext, edges: readonly FixtureTransition[]):
  { readonly ok: true; readonly reviewed: ReviewedFixtureAssertion } | { readonly ok: false; readonly reason: "invalid-proposal" | "unsupported-workflow" } {
  const validation = validateFunctionalProposal(proposal, context);
  if (!validation.executable) return { ok: false, reason: "invalid-proposal" };
  const check = validation.proposal;
  // This milestone supports precisely the resettable confirmation fixture journey.
  const selected = check.evidenceIds.map((id) => edges.filter((edge) => edge.evidenceId === id));
  if (selected.length !== 2 || selected.some((matches) => matches.length !== 1)) return { ok: false, reason: "unsupported-workflow" };
  const [first, second] = selected.map((matches) => matches[0]);
  const matchesStep = (edge: FixtureTransition, index: number) => {
    const evidence = context.evidence.filter((item) => item.id === edge.evidenceId && item.workflowId === check.workflowId);
    return evidence.length === 1 && evidence[0].stateId === edge.source.stateId && evidence[0].controlId === edge.action.controlId &&
      evidence[0].destinationStateId === edge.destination.stateId && edge.source.stateId === check.steps[index].stateId &&
      edge.action.type === "click" && edge.action.controlId === check.steps[index].controlId;
  };
  if (!matchesStep(first, 0) || !matchesStep(second, 1) || first.destination.stateId !== second.source.stateId ||
      first.source.path !== "/start" || first.destination.path !== "/assertion" || second.source.path !== "/assertion" || second.destination.path !== "/confirm" ||
      !first.source.controls.some((control) => control.id === first.action.controlId && control.role === "link" && control.label === "Open item confirmation") ||
      !second.source.controls.some((control) => control.id === second.action.controlId && control.role === "button" && control.label === "Confirm items")) {
    return { ok: false, reason: "unsupported-workflow" };
  }
  const reviewed = Object.freeze({ checkId: check.id });
  reviews.set(reviewed, { proposal: check, controls: [first.action.controlId, second.action.controlId] });
  return { ok: true, reviewed };
}

export type FixtureAssertionOutcome =
  | { readonly status: "pass" | "fail"; readonly checkId: string; readonly workflowId: string; readonly expected: number; readonly actual: number }
  | { readonly status: "execution-error"; readonly checkId: string; readonly workflowId: string; readonly expected: number };

/** Replay only the reviewed fixture steps in a fresh, isolated fixture context. */
export async function executeFixtureAssertion(reviewed: ReviewedFixtureAssertion, variant: "healthy" | "defective" | "browser-abort"): Promise<FixtureAssertionOutcome> {
  const data = reviews.get(reviewed);
  if (!data) throw new TypeError("A reviewed fixture assertion is required.");
  const { proposal, controls } = data;
  const base = { checkId: proposal.id, workflowId: proposal.workflowId, expected: proposal.assertion.expected };
  let session: Awaited<ReturnType<typeof launchFixtureBrowser>> | undefined;
  let state: Awaited<ReturnType<typeof captureDiscoveryState>> | undefined;
  try {
    if (variant !== "healthy" && variant !== "defective" && variant !== "browser-abort") throw new Error("Unsupported fixture variant.");
    session = await launchFixtureBrowser("assertion", variant);
    state = await captureDiscoveryState(session.page);
    const expectedPaths = ["/assertion", "/confirm"];
    for (let index = 0; index < controls.length; index += 1) {
      const transition = await executeFixtureTransition(session.page, state, { type: "click", stateId: state.stateId, controlId: controls[index] });
      if (!transition.ok || transition.edge.destination.path !== expectedPaths[index]) throw new Error("Fixture step failed.");
      state = transition.state;
    }
    const output = session.page.locator("#confirmed-items");
    if (await output.count() !== 1) throw new Error("Fixture assertion unavailable.");
    const value = (await output.textContent())?.trim();
    if (!value || !/^(0|[1-9]\d{0,3})$/.test(value)) throw new Error("Fixture assertion malformed.");
    const actual = Number(value);
    return { ...base, actual, status: actual === base.expected ? "pass" : "fail" };
  } catch {
    return { ...base, status: "execution-error" };
  } finally {
    await state?.dispose().catch(() => undefined);
    await session?.close().catch(() => undefined);
  }
}
