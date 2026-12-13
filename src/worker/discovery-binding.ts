import { randomUUID } from "node:crypto";
import type { ElementHandle, JSHandle, Page } from "playwright";
import { parseDiscoveryDecision } from "./discovery-decision.js";
import { observeFixtureControls, type FixtureControl } from "./fixture-observation.js";

const selector = 'a[href], button, input[type="button"], input[type="submit"]';
const activeStates = new WeakMap<Page, DiscoveryState>();

type Watch = { changed: boolean; observer: MutationObserver; document: Document; url: string };
export interface DiscoveryState {
  readonly stateId: string;
  readonly controls: readonly FixtureControl[];
  dispose(): Promise<void>;
}
interface InternalState extends DiscoveryState {
  readonly page: Page;
  readonly watch: JSHandle<Watch>;
  readonly targets: Map<string, ElementHandle>;
  disposed: boolean;
}
/** The target is a captured identity, not permission to dispatch. M10 must
 * revalidate immediately before its browser action; this check is not atomic. */
export type BoundDecision =
  | { readonly type: "click"; readonly controlId: string; resolveTarget(): Promise<ElementHandle | null>; dispatch(): Promise<boolean> }
  | { readonly type: "terminal"; readonly message: string };
export type BindingResult =
  | { readonly ok: true; readonly action: BoundDecision }
  | { readonly ok: false; readonly reason: "invalid-decision" | "stale-state" | "unknown-control" };

async function current(state: InternalState): Promise<boolean> {
  if (state.disposed || activeStates.get(state.page) !== state) return false;
  try {
    return await state.watch.evaluate((watch) => {
      if (watch.observer.takeRecords().length) watch.changed = true;
      return !watch.changed && watch.document === document && watch.url === location.href;
    });
  } catch {
    return false;
  }
}

/** Capture one bounded observation and the actual corresponding nodes. Dispose when finished. */
export async function captureDiscoveryState(page: Page): Promise<DiscoveryState> {
  await activeStates.get(page)?.dispose();
  const watch = await page.evaluateHandle(() => {
    const state: Watch = { changed: false, document, url: location.href, observer: null as unknown as MutationObserver };
    state.observer = new MutationObserver(() => { state.changed = true; });
    state.observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    return state;
  });
  const targets = new Map<string, ElementHandle>();
  const state: InternalState = {
    stateId: randomUUID(), controls: [], page, watch, targets, disposed: false,
    async dispose() {
      if (state.disposed) return;
      state.disposed = true;
      if (activeStates.get(page) === state) activeStates.delete(page);
      try { await watch.evaluate((value) => value.observer.disconnect()); } catch { /* document closed */ }
      await Promise.allSettled([watch.dispose(), ...[...targets.values()].map((target) => target.dispose())]);
    },
  };
  activeStates.set(page, state);
  try {
    const observation = await observeFixtureControls(page);
    for (const control of observation.controls) {
      const index = Number(control.id.slice("control-".length));
      const target = await page.locator(selector).nth(index).elementHandle();
      if (!target) throw new Error("Fixture changed during observation.");
      targets.set(control.id, target);
    }
    if (!await current(state)) throw new Error("Fixture changed during observation.");
    Object.defineProperty(state, "controls", { value: Object.freeze(observation.controls.map((control) => Object.freeze({ ...control }))), enumerable: true });
    return state;
  } catch (error) {
    await state.dispose();
    throw error;
  }
}

export function isDiscoveryStateForPage(state: DiscoveryState, page: Page): boolean {
  return activeStates.get(page) === state;
}

/** Validate data against the live capture; no action is dispatched here. */
export async function bindDiscoveryDecision(state: DiscoveryState, proposal: unknown): Promise<BindingResult> {
  const parsed = parseDiscoveryDecision(proposal);
  if (!parsed.ok) return parsed;
  const internal = state as InternalState;
  if (!internal.page || parsed.decision.stateId !== state.stateId || !await current(internal)) return { ok: false, reason: "stale-state" };
  if (parsed.decision.type === "terminal") return { ok: true, action: { type: "terminal", message: parsed.decision.message } };
  const controlId = parsed.decision.controlId;
  const target = internal.targets.get(controlId);
  if (!target) return { ok: false, reason: "unknown-control" };
  return { ok: true, action: { type: "click", controlId, async resolveTarget() {
    if (!await current(internal)) return null;
    try {
      const valid = await target.evaluate((element) => element.isConnected) && await target.isVisible();
      return valid && await current(internal) ? target : null;
    } catch { return null; }
  }, async dispatch() {
    if (!await current(internal)) return false;
    try {
      return await internal.page.evaluate(({ watch, element }) => {
        if (watch.observer.takeRecords().length) watch.changed = true;
        if (watch.changed || watch.document !== document || watch.url !== location.href ||
            !element.isConnected || !(element instanceof HTMLElement)) return false;
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility !== "visible" ||
            element.getClientRects().length === 0 || element.matches(":disabled")) return false;
        element.click();
        return true;
      }, { watch: internal.watch, element: target });
    } catch { return false; }
  } } };
}
