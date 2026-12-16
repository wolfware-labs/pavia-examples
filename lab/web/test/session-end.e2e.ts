import { expect, openDemo, panel, result, test } from "examples-page/testing/demo-page";

const ENDED = "Session ended, reload the page";
const QUIET_MS = 1_000;

test("keeps the session-ended line and disables controls when the socket closes during lab/count", async ({ page }) => {
  const sockets: { close(): Promise<void> }[] = [];
  await page.routeWebSocket(/\/rt$/, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await openDemo(page);

  const lab = panel(page, "Protocol lab");
  const start = lab.getByRole("button", { name: "Start" });
  const cancel = lab.getByRole("button", { name: "Cancel" });
  await lab.getByRole("radio", { name: "Server stream", exact: true }).check();
  await start.click();
  await expect(result(lab)).toHaveText(/^Item \d+ of 10$/);
  await expect(cancel).toBeEnabled();

  expect(sockets).toHaveLength(1);
  await Promise.all(sockets.map((socket) => socket.close()));
  await expect(result(lab)).toHaveText(ENDED);
  await page.waitForTimeout(QUIET_MS);
  await expect(result(lab)).toHaveText(ENDED);
  await expect(start).toBeDisabled();
  await expect(cancel).toBeDisabled();
  const radios = lab.getByRole("radio");
  await expect(radios).toHaveCount(4);
  for (const radio of await radios.all()) await expect(radio).toBeDisabled();
});
