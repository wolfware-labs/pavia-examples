import { expect, frames, openDemo, panel, test } from "examples-page/testing/demo-page";

test("the lab connects and logs the handshake", async ({ page }) => {
  await openDemo(page);
  const log = frames(panel(page, "Protocol lab"));
  await expect(log.nth(0)).toHaveText(/^sent HELLO #0/);
  await expect(log.nth(1)).toHaveText(/^received WELCOME #0/);
});
