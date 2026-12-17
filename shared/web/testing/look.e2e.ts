import { contrastRatio } from "examples-page/testing/contrast";
import { expect, openDemo, test } from "./demo-page.js";

const TEXT_MIN = 4.5;
const EDGE_MIN = 3;

function measurePage() {
  const root = document.documentElement;
  const overflow = Array.from(document.querySelectorAll("body *"))
    .filter(element => element.getBoundingClientRect().right > root.clientWidth)
    .slice(0, 5)
    .map(element => element.localName + (element.id ? "#" + element.id : ""));

  const samples = Array.from(document.querySelectorAll("[data-log] li, .caption, [data-result], input:enabled"))
    .filter(element => !(element instanceof HTMLInputElement) || element.type === "text")
    .map(element => {
      const backgrounds = [];
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        backgrounds.push(getComputedStyle(parent).backgroundColor);
      }
      const style = getComputedStyle(element);
      const edge = element instanceof HTMLInputElement;
      return {
        edge,
        label: edge ? element.name + " input border" : element.firstChild?.textContent,
        color: edge ? style.borderTopColor : style.color,
        backgrounds,
      };
    });
  return {
    ink: getComputedStyle(root).getPropertyValue("--ink").trim(),
    scrollWidth: root.scrollWidth,
    clientWidth: root.clientWidth,
    overflow,
    samples,
  };
}

for (const width of [320, 390, 860, 1200]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ colorScheme, viewport: { width, height: 900 } });

      test("loads the shared look, fits the viewport and keeps the text and field edges legible", async ({ page }) => {
        await openDemo(page);
        const logs = page.getByRole("list", { name: "Frames", exact: true });
        await expect(logs.first()).toBeAttached();
        for (const log of await logs.all()) {
          await expect(log.getByRole("listitem").filter({ hasText: /^received WELCOME/ })).toHaveCount(1);
        }

        const view = await page.evaluate(measurePage);
        expect.soft(view.ink, "missing shared --ink token").not.toBe("");
        const overflow = `Elements past ${view.clientWidth}px: ${view.overflow.join(", ")}`;
        expect.soft(view.scrollWidth, overflow).toBeLessThanOrEqual(view.clientWidth);
        for (const { color, backgrounds, edge, label } of view.samples) {
          const layers = backgrounds.filter(value => value !== "rgba(0, 0, 0, 0)");
          const description = `${label}: ${color} on ${layers.join(" over ")}`;
          let ratio;
          try {
            ratio = contrastRatio(color, backgrounds);
          } catch (error) {
            throw new Error(description, { cause: error });
          }
          expect.soft(ratio, `${description}, ratio ${ratio}`).toBeGreaterThanOrEqual(edge ? EDGE_MIN : TEXT_MIN);
        }
      });
    });
  }
}
