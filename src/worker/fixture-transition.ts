import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { bindDiscoveryDecision, captureDiscoveryState, isDiscoveryStateForPage, type DiscoveryState } from "./discovery-binding.js";
import type { FixtureControl } from "./fixture-observation.js";

type Endpoint = { readonly stateId: string; readonly path: string; readonly controls: readonly FixtureControl[] };
export interface FixtureTransition {
  readonly id: string;
  readonly evidenceId: string;
  readonly source: Endpoint;
  readonly destination: Endpoint;
  readonly action: { readonly type: "click"; readonly controlId: string };
  readonly change: { readonly urlChanged: boolean; readonly controlsChanged: boolean };
}
export type FixtureTransitionResult =
  | { readonly ok: true; readonly edge: FixtureTransition; readonly evidence: { readonly id: string; readonly source: Endpoint; readonly destination: Endpoint; readonly change: FixtureTransition["change"] }; readonly state: DiscoveryState }
  | { readonly ok: false; readonly reason: "invalid-decision" | "stale-state" | "unknown-control" | "unsupported-decision" | "execution-failed" };

/** Execute one fixture-only click and return its observed edge and new disposable state. */
export async function executeFixtureTransition(page: Page, state: DiscoveryState, proposal: unknown): Promise<FixtureTransitionResult> {
  if (!isDiscoveryStateForPage(state, page)) return { ok: false, reason: "stale-state" };
  const bound = await bindDiscoveryDecision(state, proposal);
  if (!bound.ok) return bound;
  if (bound.action.type !== "click") return { ok: false, reason: "unsupported-decision" };
  const sourceUrl = page.url();
  const source: Endpoint = { stateId: state.stateId, path: new URL(sourceUrl).pathname, controls: state.controls };
  const target = await bound.action.resolveTarget();
  if (!target) return { ok: false, reason: "stale-state" };
  try {
    const href = await target.getAttribute("href");
    const formAction = await target.evaluate((element) => element instanceof HTMLButtonElement || element instanceof HTMLInputElement ? element.form?.getAttribute("action") : null);
    const destinationUrl = href || formAction ? new URL((href || formAction)!, sourceUrl).href : null;
    if (!await bound.action.dispatch()) return { ok: false, reason: "stale-state" };
    if (destinationUrl && destinationUrl !== sourceUrl) await page.waitForURL(destinationUrl, { waitUntil: "load", timeout: 5000 });
    const next = await captureDiscoveryState(page);
    const currentUrl = page.url();
    const destination: Endpoint = { stateId: next.stateId, path: new URL(currentUrl).pathname, controls: next.controls };
    const change = { urlChanged: sourceUrl !== currentUrl, controlsChanged: JSON.stringify(source.controls) !== JSON.stringify(destination.controls) };
    const evidence = { id: randomUUID(), source, destination, change };
    return { ok: true, state: next, evidence, edge: {
      id: randomUUID(), evidenceId: evidence.id, source, destination,
      action: { type: "click", controlId: bound.action.controlId }, change,
    } };
  } catch {
    return { ok: false, reason: "execution-failed" };
  }
}
