import { describe, expect, it } from "vitest";
import type { TappedFrame } from "examples-page/wire-tap";
import { Story } from "../src/captions.js";

function frame(type: string, fields: Partial<TappedFrame> = {}): TappedFrame {
  return { direction: "received", at: 0, bytes: 1, stream: 2, type, ...fields };
}

function sent(type: string, fields: Partial<TappedFrame> = {}): TappedFrame {
  return frame(type, { direction: "sent", ...fields });
}

const call = sent("CALL", { method: "lab/count", shape: 1n });
const timed = { ...call, deadline: 1000n };
const cancel = sent("CANCEL");
const cancelled = frame("ERROR", { code: "CANCELLED" });
const expired = "1000 ms passed: this page enforces the deadline, so it cancels the call";
const clicked = "you pressed Cancel: the page tells the server to stop";
const stopped = "the page stopped reading the stream";
const confirmed = "the server stopped the call and confirms with CANCELLED";
const serverTimeout = "the server reached the unary deadline and replied with DEADLINE_EXCEEDED";
const deadlineReply = "the server honored the page's CANCEL and replied with CANCELLED";

describe("Story", () => {
  it.each([
    [sent("HELLO", { stream: 0 }), "the page opens a session and says what it supports"],
    [frame("WELCOME", { stream: 0 }), "the server accepts the session and sets its limits"],
    [sent("CALL", { method: "lab/wait", shape: 0n }), "the page starts lab/wait, a unary call"],
    [call, "the page starts lab/count, a server stream"],
    [sent("CALL", { method: "lab/sum", shape: 2n }), "the page starts lab/sum, a client stream"],
    [sent("CALL", { method: "lab/echo", shape: 3n }), "the page starts lab/echo, a two-way stream"],
    [timed, "the page starts lab/count, a server stream, and writes a 1000 ms deadline into the CALL"],
    [sent("ITEM"), "the page sends an item"],
    [frame("ITEM"), "the server sends an item"],
    [sent("END"), "the page has nothing more to send"],
    [frame("END"), "the server has nothing more to send"],
    [frame("RESULT"), "the server answers the call"],
    [sent("CREDIT", { credit: 9n }), "the page lets the server send 9 more bytes on this stream"],
    [sent("CREDIT", { credit: 1n }), "the page lets the server send 1 more byte on this stream"],
    [frame("CREDIT", { credit: 1n }), "the server lets the page send 1 more byte on this stream"],
    [frame("CREDIT", { credit: 9007199254740993n }), "the server lets the page send 9007199254740993 more bytes on this stream"],
    [frame("ERROR", { code: "FAILED_PRECONDITION" }), "the server ends the call with FAILED_PRECONDITION; the result line says why"],
    [frame("ERROR", { code: "INVALID_ARGUMENT" }), "the server ends the call with INVALID_ARGUMENT; the result line says why"],
    [frame("ERROR", { code: "42" }), "the server ends the call with 42; the result line says why"],
    [sent("PING"), "the page checks that the connection is alive"],
    [frame("PING"), "the server checks that the connection is alive"],
    [sent("PONG"), "the page answers the check"],
    [frame("PONG"), "the server answers the check"],
    [frame("undecodable", { stream: undefined }), "the tap could not split this message"],
    [frame("127"), undefined],
    [sent("CALL"), "the page starts a call"],
    [frame("ERROR"), "the server ends the call with an error"],
    [sent("CREDIT"), "the page lets the server send more bytes on this stream"],
  ] as const)("explains %o", (event, caption) => {
    expect(new Story().narrate(event)).toBe(caption);
  });

  it.each([
    ["the page cancels first", [cancel], "CANCELLED", deadlineReply],
    ["the server expires the call first", [], "DEADLINE_EXCEEDED", serverTimeout],
    ["CANCEL crosses the timeout", [cancel], "DEADLINE_EXCEEDED", serverTimeout],
  ] as const)("explains the unary deadline when %s", (_, sentFrames, code, reply) => {
    const story = new Story();
    story.narrate(sent("CALL", { method: "lab/wait", shape: 0n, deadline: 1000n }));
    for (const event of sentFrames) expect(story.narrate(event)).toBe(expired);
    expect(story.narrate(frame("ERROR", { code }))).toBe(reply);
  });

  it("gives a click priority over the deadline and ignores an item in flight", () => {
    const story = new Story();
    story.narrate(timed);
    story.clicked();
    expect(story.narrate(cancel)).toBe(clicked);
    expect(story.narrate(frame("ITEM"))).toBe("arrived after CANCEL: the page ignores it");
    expect(story.narrate(cancelled)).toBe(confirmed);
  });

  it.each([
    ["a deadline", timed, expired],
    ["the page stopping the stream", call, stopped],
  ] as const)("ignores an item in flight after CANCEL from %s", (_, start, reason) => {
    const story = new Story();
    story.narrate(start);
    expect(story.narrate(cancel)).toBe(reason);
    expect(story.narrate(frame("ITEM"))).toBe("arrived after CANCEL: the page ignores it");
  });

  it("uses the CALL deadline even with identical timestamps", () => {
    const story = new Story();
    story.narrate(timed);
    expect(story.narrate(cancel)).toBe(expired);
    expect(story.narrate(cancelled)).toBe(deadlineReply);
  });

  it("keeps the reason on the stream while a new call starts", () => {
    const story = new Story();
    story.narrate(timed);
    story.narrate(cancel);
    story.narrate({ ...call, stream: 4 });
    expect(story.narrate({ ...cancel, stream: 4 })).toBe(stopped);
    expect(story.narrate(cancelled)).toBe(deadlineReply);
    expect(story.narrate({ ...cancelled, stream: 4 })).toBe(confirmed);
  });

  it("does not carry a click after RESULT into the next call", () => {
    const story = new Story();
    story.narrate(sent("CALL", { method: "lab/wait", shape: 0n }));
    story.narrate(frame("RESULT"));
    story.clicked();
    story.narrate({ ...timed, stream: 4 });
    expect(story.narrate({ ...cancel, stream: 4 })).toBe(expired);
  });

  it("makes no state for a stream without a page CALL", () => {
    const story = new Story();
    story.narrate(frame("CALL", { method: "other/start", shape: 1n, deadline: 1000n }));
    story.clicked();
    expect(story.narrate(cancel)).toBe(stopped);
    expect(story.narrate(frame("ITEM"))).toBe("the server sends an item");
  });

  it.each([
    [sent("CALL", { method: "lab/wait", shape: 0n, deadline: 1000n }), [frame("RESULT")]],
    [timed, [frame("ERROR", { code: "INTERNAL" })]],
    [timed, [frame("END")]],
    [sent("CALL", { method: "lab/echo", shape: 3n, deadline: 1000n }), [sent("END"), frame("END")]],
    [sent("CALL", { method: "lab/echo", shape: 3n, deadline: 1000n }), [cancel, frame("END")]],
  ] as const)("drops state for %o after %o", (start, end) => {
    const story = new Story();
    story.narrate(start);
    for (const event of end) story.narrate(event);
    expect(story.narrate(cancel)).toBe(stopped);
    expect(story.narrate(frame("ITEM"))).toBe("the server sends an item");
    story.narrate({ ...timed, stream: 4 });
    expect(story.narrate({ ...cancel, stream: 4 })).toBe(expired);
  });

  it("keeps the two-way deadline after the server's END alone", () => {
    const story = new Story();
    story.narrate(sent("CALL", { method: "lab/echo", shape: 3n, deadline: 1000n }));
    story.narrate(frame("END"));
    expect(story.narrate(cancel)).toBe(expired);
  });

  it("keeps a two-way call open after the page's END alone", () => {
    const story = new Story();
    story.narrate(sent("CALL", { method: "lab/echo", shape: 3n, deadline: 1000n }));
    story.narrate(sent("END"));
    expect(story.narrate(cancel)).toBe(expired);
  });
});
