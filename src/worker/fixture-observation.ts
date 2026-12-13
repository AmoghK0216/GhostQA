import type { Locator, Page } from "playwright";

const CONTROL_SELECTOR = 'a[href], button, input[type="button"], input[type="submit"]';
const MAX_CONTROLS = 50;
const MAX_CANDIDATES = 500;
const MAX_LABEL_LENGTH = 120;

export interface FixtureControl {
  readonly id: string;
  readonly role: "link" | "button";
  readonly label: string;
}

export interface FixtureControlObservation {
  readonly controls: readonly FixtureControl[];
}

/** Observe only visible, labelled fixture controls; never collect input values or raw DOM. */
export async function observeFixtureControls(page: Page): Promise<FixtureControlObservation> {
  const candidates = page.locator(CONTROL_SELECTOR);
  const count = await candidates.count();
  const controls: FixtureControl[] = [];
  for (let index = 0; index < Math.min(count, MAX_CANDIDATES) && controls.length < MAX_CONTROLS; index += 1) {
    const candidate = candidates.nth(index);
    if (!(await candidate.isVisible())) continue;
    const details = await candidate.evaluate((element) => {
      const tag = element.tagName.toLowerCase();
      // Only button-like inputs use their value as a caption; text-entry values are excluded.
      const caption = element.getAttribute("aria-label") ||
        (element instanceof HTMLInputElement ? element.value : (element as HTMLElement).innerText) || "";
      return { role: tag === "a" ? "link" as const : "button" as const, caption };
    });
    const label = details.caption.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
    if (!label) continue;
    controls.push({ id: `control-${index}`, role: details.role, label });
  }
  return { controls };
}

/** Resolve only IDs present in the current bounded observation. */
export async function resolveFixtureControl(page: Page, id: string): Promise<Locator | null> {
  const observation = await observeFixtureControls(page);
  if (!observation.controls.some((control) => control.id === id)) return null;
  return page.locator(CONTROL_SELECTOR).nth(Number(id.slice("control-".length)));
}
