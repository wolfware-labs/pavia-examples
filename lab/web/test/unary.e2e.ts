import { test } from "examples-page/testing/demo-page";
import { experiment } from "./lab-page.js";

test("lab/wait finishes normally", async ({ page }) => {
  await experiment(page, "wait", "finish");
});

test("Cancel stops lab/wait", async ({ page }) => {
  await experiment(page, "wait", "cancel");
});

test("lab/wait ends at the one-second deadline regardless of which timer fires first", async ({ page }) => {
  await experiment(page, "wait", "deadline");
});

test("lab/wait ends with the requested typed error", async ({ page }) => {
  await experiment(page, "wait", "error");
});
