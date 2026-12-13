import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { isFixturePage } from "./fixture-browser.js";

export type OverflowViewport = "mobile" | "desktop";
export type FixtureOverflowResult =
  | { readonly status: "measured"; readonly viewport: OverflowViewport; readonly viewportWidth: number; readonly documentWidth: number; readonly overflow: boolean; readonly screenshot: { readonly id: string; readonly png: Buffer } | null }
  | { readonly status: "execution-error"; readonly viewport: OverflowViewport };

/** Fixed synthetic-fixture measurement. A screenshot is captured only for detected overflow. */
export async function checkFixtureOverflow(page: Page, viewport: OverflowViewport): Promise<FixtureOverflowResult> {
  if (viewport !== "mobile" && viewport !== "desktop") throw new TypeError("Unsupported viewport.");
  try {
    if (!isFixturePage(page)) throw new Error("An active bundled fixture page is required.");
    const size = viewport === "mobile" ? { width: 375, height: 812 } : { width: 1280, height: 800 };
    await page.setViewportSize(size);
    const measurements = await page.evaluate(() => ({ viewportWidth: document.documentElement.clientWidth, documentWidth: document.documentElement.scrollWidth }));
    if (!Number.isSafeInteger(measurements.viewportWidth) || measurements.viewportWidth < 1 || !Number.isSafeInteger(measurements.documentWidth) || measurements.documentWidth < 1) throw new Error("Invalid measurement.");
    const overflow = measurements.documentWidth > measurements.viewportWidth;
    const screenshot = overflow ? { id: randomUUID(), png: await page.screenshot({ type: "png" }) } : null;
    return { status: "measured", viewport, ...measurements, overflow, screenshot };
  } catch {
    return { status: "execution-error", viewport };
  }
}
