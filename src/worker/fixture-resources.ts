import { performance } from "node:perf_hooks";
import type { Page, Request, Response } from "playwright";
import { isFixturePage } from "./fixture-browser.js";

export interface FixtureResourceObservation {
  readonly pageId: string;
  readonly pagePath: string;
  /** The action window open when the request began; not proof of causation. */
  readonly actionWindowId: string | null;
  readonly resourcePath: string;
  readonly status: number | null;
  readonly failed: boolean;
  readonly durationMs: number;
}
export interface FixtureResourceObserver {
  withAction<T>(actionId: string, operation: () => Promise<T>): Promise<T>;
  observations(): readonly FixtureResourceObservation[];
  dispose(): void;
}
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/.test(value);
const activePages = new WeakSet<Page>();

/** Observe browser traffic already in flight; never dispatch diagnostic requests. */
export function observeFixtureResources(page: Page, pageId: string): FixtureResourceObserver {
  if (!validId(pageId) || !isFixturePage(page)) throw new TypeError("An active fixture page and page ID are required.");
  if (activePages.has(page)) throw new Error("A resource observer is already active for this page.");
  const origin = new URL(page.url()).origin;
  const pending = new Map<Request, { start: number; pagePath: string; resourcePath: string; actionWindowId: string | null; status: number | null }>();
  const events: FixtureResourceObservation[] = [];
  let action: string | null = null;
  let disposed = false;
  const onRequest = (request: Request) => {
    if (disposed || events.length + pending.size >= 100) return;
    try {
      const url = new URL(request.url());
      if (url.origin !== origin || url.pathname.length > 512) return;
      const pagePath = request.isNavigationRequest() ? url.pathname : new URL(request.frame().url()).pathname;
      if (pagePath.length > 512) return;
      pending.set(request, { start: performance.now(), pagePath, resourcePath: url.pathname, actionWindowId: action, status: null });
    } catch { /* Ignore non-fixture or unavailable frame metadata. */ }
  };
  const onResponse = (response: Response) => {
    const item = pending.get(response.request());
    if (item) item.status = response.status();
  };
  const finish = (request: Request, networkFailed: boolean) => {
    const item = pending.get(request);
    if (!item) return;
    pending.delete(request);
    if (!disposed) events.push({ pageId, pagePath: item.pagePath, actionWindowId: item.actionWindowId, resourcePath: item.resourcePath,
      status: item.status, failed: networkFailed || (item.status !== null && item.status >= 400), durationMs: Math.max(0, performance.now() - item.start) });
  };
  const onFinished = (request: Request) => finish(request, false);
  const onFailed = (request: Request) => finish(request, true);
  page.on("request", onRequest); page.on("response", onResponse); page.on("requestfinished", onFinished); page.on("requestfailed", onFailed);
  activePages.add(page);
  return {
    async withAction<T>(actionId: string, operation: () => Promise<T>): Promise<T> {
      if (disposed || action !== null || !validId(actionId) || typeof operation !== "function") throw new TypeError("A valid, non-overlapping action is required.");
      action = actionId;
      try { return await operation(); } finally { action = null; }
    },
    observations() { return events.map((event) => ({ ...event })); },
    dispose() {
      if (disposed) return;
      disposed = true;
      page.off("request", onRequest); page.off("response", onResponse); page.off("requestfinished", onFinished); page.off("requestfailed", onFailed);
      pending.clear(); activePages.delete(page);
    },
  };
}
