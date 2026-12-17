import { expect, frames, openDemo, panel, result, test } from "examples-page/testing/demo-page";

test("the four panels switch from one column to two above 832 px", async ({ page }) => {
  await openDemo(page);
  const panels = page.getByRole("main").getByRole("region");
  await expect(panels).toHaveCount(4);
  const columnCount = () => panels.evaluateAll(cards =>
    new Set(cards.map(card => card.getBoundingClientRect().left)).size,
  );
  for (const [width, columns] of [[320, 1], [390, 1], [832, 1], [833, 2], [860, 2]] as const) {
    await page.setViewportSize({ width, height: 900 });
    expect(await columnCount(), `panel columns at ${width}px`).toBe(columns);
  }
  await page.setViewportSize({ width: 1200, height: 900 });
  expect(await columnCount(), "panel columns at 1200px").toBe(2);
  await page.addStyleTag({ content: "body { padding-inline: 1rem }" });
  expect(await columnCount(), "two columns even with room for three at 1200px").toBe(2);
});

test("long names, messages and frame methods wrap at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await openDemo(page);
  const greeting = panel(page, "Unary call");
  const name = "W".repeat(40);
  await greeting.getByLabel("Name").fill(name);
  await greeting.getByRole("button", { name: "Greet" }).click();
  await expect(result(greeting)).toHaveText(`Hello, ${name}!`);

  const chat = panel(page, "Bidirectional stream");
  const line = "x".repeat(500);
  await chat.getByLabel("Message").fill(line);
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("list", { name: "Conversation" })).toContainText(`Server: ${line}`);

  const call = frames(greeting).filter({ hasText: /^sent CALL #\d+ greeting\/hello/ });
  await call.evaluate(row => {
    row.textContent = (row.textContent ?? "").replace("greeting/hello", "greeting/" + "x".repeat(64));
  });
  const lists = page.getByRole("list", { name: "Frames", exact: true })
    .or(page.getByRole("list", { name: "Conversation", exact: true }));
  await expect(lists).toHaveCount(5);
  for (const element of [result(greeting), ...await lists.all()]) {
    const { scrollWidth, clientWidth } = await element.evaluate(el => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollWidth, element.toString()).toBeLessThanOrEqual(clientWidth);
  }
});
