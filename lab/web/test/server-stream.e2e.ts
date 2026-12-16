import { test } from "examples-page/testing/demo-page";
import { experiment } from "./lab-page.js";

test("lab/count finishes normally", async ({ page }) => {
  await experiment(page, "count", "finish");
});

test("Cancel stops lab/count", async ({ page }) => {
  await experiment(page, "count", "cancel");
});

test("the page enforces a one-second deadline on lab/count", async ({ page }) => {
  await experiment(page, "count", "deadline");
});

test("lab/count ends with the requested typed error", async ({ page }) => {
  await experiment(page, "count", "error");
});
