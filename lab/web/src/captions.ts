import type { TappedFrame } from "examples-page/wire-tap";

const UNARY = 0n;
const SERVER_STREAM = 1n;
const TWO_WAY = 3n;
const shapes = new Map([
  [UNARY, "unary call"],
  [SERVER_STREAM, "server stream"],
  [2n, "client stream"],
  [TWO_WAY, "two-way stream"],
]);

interface Call {
  readonly method: string;
  readonly shape: bigint;
  readonly deadline: bigint | undefined;
  clicked: boolean;
  cancelled?: "click" | "deadline" | "other";
  pageEnded: boolean;
  serverEnded: boolean;
}

function cancellation(call: Call | undefined): string {
  if (call?.clicked) {
    call.cancelled = "click";
    return "you pressed Cancel: the page tells the server to stop";
  }
  if (call?.deadline !== undefined) {
    call.cancelled = "deadline";
    return `${call.deadline} ms passed: this page enforces the deadline, so it cancels the call`;
  }
  if (call) call.cancelled = "other";
  return "the page stopped reading the stream";
}

function failure(code: string | undefined, call: Call | undefined): string {
  if (code === undefined) return "the server ends the call with an error";
  if (code === "DEADLINE_EXCEEDED" && call?.shape === UNARY) {
    return "the server reached the unary deadline and replied with DEADLINE_EXCEEDED";
  }
  if (code !== "CANCELLED") return `the server ends the call with ${code}; the result line says why`;
  if (call?.cancelled === "deadline") {
    return "the server honored the page's CANCEL and replied with CANCELLED";
  }
  return "the server stopped the call and confirms with CANCELLED";
}

/** Explains the lab's frames in wire order, from the page's point of view. */
export class Story {
  readonly #calls = new Map<number, Call>();
  #active: Call | undefined;

  /** Record a click before aborting the active call. A late click has no effect. */
  clicked(): void {
    if (this.#active) this.#active.clicked = true;
  }

  /** Advances the stream's state as it captions a frame. Call exactly once for each frame in the log. */
  narrate(frame: TappedFrame): string | undefined {
    const { type, direction, stream, method, shape, deadline, credit } = frame;
    const sent = direction === "sent";
    const who = sent ? "the page" : "the server";
    const call = stream === undefined ? undefined : this.#calls.get(stream);
    if (call && stream !== undefined) {
      if (sent && (type === "END" || type === "CANCEL")) call.pageEnded = true;
      if (!sent && type === "END") call.serverEnded = true;
      const ended = call.serverEnded && (call.shape === SERVER_STREAM || (call.shape === TWO_WAY && call.pageEnded));
      if (ended || (!sent && (type === "RESULT" || type === "ERROR"))) {
        this.#calls.delete(stream);
        if (this.#active === call) this.#active = undefined;
      }
    }
    switch (type) {
      case "HELLO":
        return "the page opens a session and says what it supports";
      case "WELCOME":
        return "the server accepts the session and sets its limits";
      case "CALL": {
        if (!sent || stream === undefined || method === undefined || shape === undefined) return `${who} starts a call`;
        const name = shapes.get(shape);
        if (name === undefined) return "the page starts a call";
        this.#active = { method, shape, deadline, clicked: false, pageEnded: false, serverEnded: false };
        this.#calls.set(stream, this.#active);
        const limit = deadline === undefined ? "" : `, and writes a ${deadline} ms deadline into the CALL`;
        return `the page starts ${method}, a ${name}${limit}`;
      }
      case "ITEM":
        if (!sent && call?.cancelled) return "arrived after CANCEL: the page ignores it";
        return `${who} sends an item`;
      case "END":
        return `${who} has nothing more to send`;
      case "RESULT":
        return "the server answers the call";
      case "CREDIT": {
        const peer = sent ? "the server" : "the page";
        const amount = credit === undefined ? "" : `${credit} `;
        const unit = credit === 1n ? "byte" : "bytes";
        return `${who} lets ${peer} send ${amount}more ${unit} on this stream`;
      }
      case "CANCEL":
        if (!sent) return "the server tells the page to stop";
        if (this.#active === call) this.#active = undefined;
        return cancellation(call);
      case "ERROR":
        return failure(frame.code, call);
      case "PING":
        return `${who} checks that the connection is alive`;
      case "PONG":
        return `${who} answers the check`;
      case "undecodable":
        return "the tap could not split this message";
      default:
        return undefined;
    }
  }
}
