import { expect, panel, result, test } from "examples-page/testing/demo-page";
import { experiment } from "./lab-page.js";

test("lab/echo finishes normally", async ({ page }) => {
  await experiment(page, "echo", "finish");
  const lab = panel(page, "Protocol lab");
  for (const name of ["Start", "Send an item", "Finish sending"]) {
    await lab.getByRole("button", { name }).click();
  }
  await expect(result(lab)).toHaveText("Both sides ended the call after 1 item");
});

test("Cancel stops lab/echo", async ({ page }) => {
  await experiment(page, "echo", "cancel");
});

test("the page enforces a one-second deadline on lab/echo", async ({ page }) => {
  await experiment(page, "echo", "deadline");
});

test("lab/echo ends with the requested typed error", async ({ page }) => {
  await experiment(page, "echo", "error");
});
