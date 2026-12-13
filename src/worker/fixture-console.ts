import type { ConsoleMessage, Page } from "playwright";
import { isFixturePage } from "./fixture-browser.js";

export interface FixtureConsoleObservation {
  readonly pageId: string;
  readonly path: string;
  /** Action whose observation window was open; this does not establish causation. */
  readonly actionWindowId: string | null;
  readonly text: string;
}
export interface FixtureConsoleObserver {
  withAction<T>(actionId: string, operation: () => Promise<T>): Promise<T>;
  observations(): readonly FixtureConsoleObservation[];
  dispose(): void;
}
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/.test(value);
const activePages = new WeakSet<Page>();

/** Bounded observations only: errors are not classified as findings. */
export function observeFixtureConsole(page: Page, pageId: string): FixtureConsoleObserver {
  if (!validId(pageId) || !isFixturePage(page)) throw new TypeError("An active fixture page and page ID are required.");
  if (activePages.has(page)) throw new Error("A console observer is already active for this page.");
  const events: FixtureConsoleObservation[] = [];
  let action: string | null = null;
  let disposed = false;
  const onConsole = (message: ConsoleMessage) => {
    if (disposed || message.type() !== "error" || events.length >= 100 || !isFixturePage(page)) return;
    events.push({ pageId, path: new URL(page.url()).pathname, actionWindowId: action, text: message.text().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 512) });
  };
  page.on("console", onConsole);
  activePages.add(page);
  return {
    async withAction<T>(actionId: string, operation: () => Promise<T>): Promise<T> {
      if (disposed || action !== null || !validId(actionId) || typeof operation !== "function") throw new TypeError("A valid, non-overlapping action is required.");
      action = actionId;
      try { return await operation(); } finally { action = null; }
    },
    observations() { return events.map((event) => ({ ...event })); },
    dispose() { if (!disposed) { disposed = true; page.off("console", onConsole); activePages.delete(page); } },
  };
}
