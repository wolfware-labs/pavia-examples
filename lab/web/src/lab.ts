import { type CallOptions, StatusCode, StatusError } from "@pavia/client";
import { Lines } from "examples-page/lines";
import { openPanel, part, showResult } from "examples-page/panel";
import { Story } from "./captions.js";
import { LabClient, LabCountError, LabEchoError, LabSumError, LabWaitError } from "./contract.js";

const DEADLINE_MS = 1_000;

type Shape = "unary" | "server-stream" | "client-stream" | "two-way";

function isShape(value: string): value is Shape {
  return value === "unary" || value === "server-stream" || value === "client-stream" || value === "two-way";
}

type Running = { phase: "running"; stop: AbortController; items: Lines<number> | undefined; next: number };
type State = { phase: "idle" } | Running;

function itemCount(items: number): string {
  return `${items} ${items === 1 ? "item" : "items"}`;
}

function failure(error: StatusError, shape: Shape): string {
  if (error.code === StatusCode.CANCELLED) {
    return "Cancelled: the page sent CANCEL, which the server answers with ERROR CANCELLED";
  }
  if (error.code === StatusCode.DEADLINE_EXCEEDED) {
    const message = `Deadline passed after ${DEADLINE_MS} ms`;
    return shape === "unary" ? message : `${message} (enforced by this page)`;
  }
  if (
    error instanceof LabWaitError ||
    error instanceof LabCountError ||
    error instanceof LabSumError ||
    error instanceof LabEchoError
  ) {
    if (error.code === StatusCode.FAILED_PRECONDITION && error.detail !== undefined) {
      const count = itemCount(error.detail.items);
      return `The server ended the call with FAILED_PRECONDITION after ${count} (typed detail EndedOnRequest)`;
    }
  }
  return error.message;
}

/** Connects once and runs one call at a time. The frame log spans all calls on this connection. */
export async function mountLab(section: HTMLElement): Promise<void> {
  const settings = part(section, "[data-settings]", HTMLFieldSetElement);
  const deadline = part(section, "[name=deadline]", HTMLInputElement);
  const fail = part(section, "[name=fail]", HTMLInputElement);
  const start = part(section, "[name=start]", HTMLButtonElement);
  const cancel = part(section, "[name=cancel]", HTMLButtonElement);
  const send = part(section, "[name=send]", HTMLButtonElement);
  const finish = part(section, "[name=finish]", HTMLButtonElement);
  const log = part(section, "[data-log]", HTMLOListElement);
  const story = new Story();
  const connection = await openPanel(section, {}, {
    caption: (frame) => story.narrate(frame),
    observe: () => { log.scrollTop = log.scrollHeight; },
  });
  if (connection === undefined) return;
  const lab = new LabClient(connection);
  let state: State = { phase: "idle" };

  function controls(): void {
    settings.disabled = start.disabled = state.phase === "running";
    cancel.disabled = state.phase === "idle" || state.stop.signal.aborted;
    send.disabled = finish.disabled = state.phase === "idle" || state.items === undefined || state.stop.signal.aborted;
  }

  async function run(shape: Shape, call: Running, options: CallOptions): Promise<string> {
    switch (shape) {
      case "unary":
        return `The server answered: ${await lab.wait(fail.checked, options)}`;
      case "server-stream":
        for await (const item of lab.count(fail.checked, options)) showResult(section, `Item ${item} of 10`);
        return "The server ended the stream after 10 items";
      case "client-stream":
      case "two-way": {
        const items = new Lines<number>();
        call.items = items;
        controls();
        showResult(section, "Send an item to start at 1, then finish sending when ready.");
        if (shape === "client-stream") {
          const sum = await lab.sum(fail.checked, items, options);
          return `The server answered: the sum is ${sum}`;
        }
        let received = 0;
        for await (const item of lab.echo(fail.checked, items, options)) {
          received++;
          showResult(section, `The server echoed ${item}`);
        }
        return `Both sides ended the call after ${itemCount(received)}`;
      }
      default:
        return shape satisfies never;
    }
  }

  start.addEventListener("click", async () => {
    if (state.phase !== "idle") return;
    const shape = part(settings, "[name=shape]:checked", HTMLInputElement).value;
    if (!isShape(shape)) throw new Error(`Unknown call shape: ${shape}`);
    const call: Running = { phase: "running", stop: new AbortController(), items: undefined, next: 1 };
    state = call;
    controls();
    showResult(section, "Waiting for the server...");
    try {
      const options = { signal: call.stop.signal, deadline: deadline.checked ? DEADLINE_MS : undefined };
      showResult(section, await run(shape, call, options));
    } catch (error) {
      if (!(error instanceof StatusError)) throw error;
      showResult(section, failure(error, shape));
    } finally {
      call.items?.end();
      state = { phase: "idle" };
      controls();
    }
  });

  send.addEventListener("click", () => {
    if (state.phase !== "running" || !state.items) return;
    const item = state.next++;
    state.items.push(item);
    showResult(section, `Sent ${item}. Send another item or finish sending.`);
  });
  finish.addEventListener("click", () => {
    if (state.phase !== "running" || !state.items) return;
    state.items.end();
    state.items = undefined;
    controls();
  });
  cancel.addEventListener("click", () => {
    if (state.phase !== "running") return;
    story.clicked();
    state.stop.abort();
    controls();
  });
}
