import { expect, panel, result, test } from "examples-page/testing/demo-page";
import { experiment } from "./lab-page.js";

test("lab/sum finishes normally", async ({ page }) => {
  await experiment(page, "sum", "finish");
});

test("Cancel stops lab/sum", async ({ page }) => {
  await experiment(page, "sum", "cancel");
});

test("the page enforces a one-second deadline on lab/sum", async ({ page }) => {
  await experiment(page, "sum", "deadline");
});

test("lab/sum ends with the requested typed error", async ({ page }) => {
  await experiment(page, "sum", "error");
  const lab = panel(page, "Protocol lab");
  for (const name of ["Start", "Send an item", "Finish sending"]) {
    await lab.getByRole("button", { name }).click();
  }
  await expect(result(lab)).toHaveText(
    "The server ended the call with FAILED_PRECONDITION after 1 item (typed detail EndedOnRequest)",
  );
});
