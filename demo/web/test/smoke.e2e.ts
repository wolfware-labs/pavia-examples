import { expect, frames, openDemo, panel, test } from "examples-page/testing/demo-page";

const PANELS = ["Unary call", "Server stream", "Bidirectional stream", "Server calls and notifications"];

test("the four-panel demo opens and every panel logs the handshake", async ({ page }) => {
  await openDemo(page);
  await expect(page).toHaveTitle("Four-panel demo | Pavia");
  await expect(page.locator("h1")).toHaveText("Four-panel demo");
  for (const title of PANELS) {
    const log = frames(panel(page, title));
    await expect(log.filter({ hasText: /^sent HELLO #0/ })).toHaveCount(1);
    await expect(log.filter({ hasText: /^received WELCOME #0/ })).toHaveCount(1);
  }
});

test("Tab reaches every Frames list and the Conversation list in page order", async ({ page }) => {
  await openDemo(page);
  await expect(page.locator("fieldset:enabled")).toHaveCount(PANELS.length);
  const logs = page.getByRole("list", { name: "Frames", exact: true });
  const conversation = page.getByRole("list", { name: "Conversation", exact: true });
  await expect(logs).toHaveCount(PANELS.length);
  await expect(conversation).toHaveCount(1);
  const lists = logs.or(conversation);
  for (const list of await lists.all()) await expect(list).toHaveAttribute("tabindex", "0");
  const controls = page.locator("input:enabled:visible, button:enabled:visible");
  for (const stop of await controls.or(lists).all()) {
    await page.keyboard.press("Tab");
    await expect(stop).toBeFocused();
  }
});
