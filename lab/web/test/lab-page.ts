import type { Locator, Page } from "@playwright/test";
import { expect, frames, openDemo, panel, result } from "examples-page/testing/demo-page";

const calls = {
  wait: "Unary call",
  count: "Server stream",
  sum: "Client stream",
  echo: "Two-way stream",
};
type Method = keyof typeof calls;
type Ending = "finish" | "cancel" | "deadline" | "error";

const send = "sent ITEM: the page sends an item";
const grant = "received CREDIT: the server lets the page send 1 more byte on this stream";
const receive = "received ITEM: the server sends an item";
const returnCredit = "sent CREDIT: the page lets the server send 1 more byte on this stream";
const answer = "received RESULT: the server answers the call";
const end = "received END: the server has nothing more to send";
const error = "received ERROR: the server ends the call with FAILED_PRECONDITION; the result line says why";

const deadlineCancel = "sent CANCEL: 1000 ms passed: this page enforces the deadline, so it cancels the call";
const deadlineReply = "received ERROR: the server honored the page's CANCEL and replied with CANCELLED";
const serverTimeout = "received ERROR: the server reached the unary deadline and replied with DEADLINE_EXCEEDED";

const finish = {
  wait: "The server answered: done after 3 s",
  count: "The server ended the stream after 10 items",
  sum: "The server answered: the sum is 6",
  echo: "Both sides ended the call after 3 items",
};

async function start(page: Page, method: Method, ending: Ending): Promise<Locator> {
  await openDemo(page);
  const lab = panel(page, "Protocol lab");
  await expect(result(lab)).toHaveText("Connected.");
  const shape = lab.getByRole("radio", { name: calls[method], exact: true });
  expect(await shape.count(), `missing ${calls[method]} radio`).toBe(1);
  await shape.check();
  if (ending === "deadline") await lab.getByLabel("1 s deadline").check();
  if (ending === "error") await lab.getByLabel("End with an error").check();
  await expect(lab.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(lab.getByRole("button", { name: "Send an item" })).toBeDisabled();
  await lab.getByRole("button", { name: "Start" }).click();
  await expect(frames(lab).filter({ hasText: /^sent CALL / })).toHaveCount(1);
  return lab;
}

async function sendItems(lab: Locator, method: "sum" | "echo", count: number): Promise<string[]> {
  const lines: string[] = [];
  const reply = method === "echo" ? /^sent CREDIT / : /^received CREDIT /;
  for (let item = 1; item <= count; item++) {
    await lab.getByRole("button", { name: "Send an item" }).click();
    await expect(frames(lab).filter({ hasText: reply })).toHaveCount(item);
    lines.push(send, grant);
    if (method === "echo") lines.push(receive, returnCredit);
  }
  return lines;
}

async function checkLog(lab: Locator, expected: string[], endings: string[][]): Promise<void> {
  const log = frames(lab).filter({ hasText: /^(sent|received) (CALL|ITEM|CREDIT|END|RESULT|CANCEL|ERROR) / });
  const entries = await log.evaluateAll(lines => lines.map(line => ({
    frame: line.firstChild?.textContent,
    caption: line.querySelector(".caption")?.textContent,
  })));
  const stream = entries[0]?.frame?.match(/#(\d+)/)?.[1];
  expect(stream).toBeDefined();
  const actual = entries.map(({ frame, caption }) => {
    expect(frame).toMatch(new RegExp(` #${stream}( lab/\\w+)?, \\d+ bytes?$`));
    return `${frame?.split(",")[0]?.replace(` #${stream}`, "")}: ${caption}`;
  });
  const late = "received ITEM: arrived after CANCEL: the page ignores it";
  const candidates = endings.map(ending => {
    const candidate = [...expected, ...ending];
    const cancelled = candidate.findIndex(line => line.startsWith("sent CANCEL:"));
    if (cancelled >= 0) {
      let index = cancelled + 1;
      while (actual[index] === late) {
        candidate.splice(index, 0, late);
        index++;
      }
    }
    return candidate;
  });
  expect(candidates).toContainEqual(actual);
}

/** Checks a complete call on a fresh connection, including each frame and its caption in wire order. */
export async function experiment(page: Page, method: Method, ending: Ending): Promise<void> {
  const lab = await start(page, method, ending);
  const limit = ending === "deadline" ? ", and writes a 1000 ms deadline into the CALL" : "";
  const expected = [`sent CALL lab/${method}: the page starts lab/${method}, a ${calls[method].toLowerCase()}${limit}`];
  const interrupted = ending === "cancel" || ending === "deadline";
  if (method === "sum" || method === "echo") {
    if (ending !== "deadline") expected.push(...await sendItems(lab, method, interrupted ? 1 : 3));
    if (!interrupted) {
      await lab.getByRole("button", { name: "Finish sending" }).click();
      expected.push("sent END: the page has nothing more to send");
    }
  }
  if (ending === "cancel") {
    if (method === "count") await expect(result(lab)).toHaveText(/^Item \d+ of 10$/);
    await lab.getByRole("button", { name: "Cancel" }).click();
  }
  const terminal = interrupted || ending === "error" ? "ERROR" : method === "count" || method === "echo" ? "END" : "RESULT";
  await expect(frames(lab).filter({ hasText: new RegExp(`^received ${terminal} `) })).toHaveCount(1, { timeout: 15000 });
  if (method === "count") {
    const count = await frames(lab).filter({ hasText: /^sent CREDIT / }).count();
    if (interrupted) {
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(10);
    } else {
      expect(count).toBe(10);
    }
    for (let item = 0; item < count; item++) expected.push(receive, returnCredit);
  }
  let endings: string[][];
  if (ending === "deadline" && method === "wait") {
    endings = [[deadlineCancel, deadlineReply], [serverTimeout], [deadlineCancel, serverTimeout]];
    await expect(frames(lab).filter({ hasText: /^received ITEM / })).toHaveCount(0);
    await expect(result(lab)).toHaveText("Deadline passed after 1000 ms");
  } else if (ending === "deadline") {
    endings = [[deadlineCancel, deadlineReply]];
    await expect(result(lab)).toHaveText("Deadline passed after 1000 ms (enforced by this page)");
  } else if (ending === "cancel") {
    endings = [[
      "sent CANCEL: you pressed Cancel: the page tells the server to stop",
      "received ERROR: the server stopped the call and confirms with CANCELLED",
    ]];
    await expect(result(lab)).toHaveText("Cancelled: the page sent CANCEL, which the server answers with ERROR CANCELLED");
  } else if (ending === "error") {
    const items = { wait: 0, count: 10, sum: 3, echo: 3 };
    endings = [[error]];
    await expect(result(lab)).toHaveText(
      `The server ended the call with FAILED_PRECONDITION after ${items[method]} items (typed detail EndedOnRequest)`,
    );
  } else {
    endings = [[terminal === "RESULT" ? answer : end]];
    await expect(result(lab)).toHaveText(finish[method]);
  }
  await checkLog(lab, expected, endings);
  await expect(lab.getByRole("button", { name: "Start" })).toBeEnabled();
}
