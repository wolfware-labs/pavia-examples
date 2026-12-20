import { encodeMessages, FrameType, payloadLength, type RawFrame, toRawFrame, type WsFrame } from "@pavia/client/wire";
import { describe, expect, it } from "vitest";
import { RoundTrips, type TappedFrame, tappedWebSocket } from "examples-page/wire-tap";

type Listener = ((event: { readonly data: unknown }) => void) | null;

class FakeSocket {
  readonly sent: Uint8Array[] = [];
  readonly protocol = "pavia.1";
  readonly bufferedAmount = 0;
  binaryType = "blob";
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: { readonly code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  #onmessage: Listener = null;

  constructor(
    readonly url: string,
    readonly protocols: string | string[],
  ) {}

  get onmessage(): Listener {
    return this.#onmessage;
  }

  set onmessage(listener: Listener) {
    this.#onmessage = listener;
  }

  send(data: Uint8Array): void {
    this.sent.push(data);
  }

  close(): void {}

  deliver(data: unknown): void {
    this.#onmessage?.({ data });
  }
}

const DATA = Uint8Array.from([1, 2, 3]);

function call(method: string): RawFrame {
  return toRawFrame({ type: "CALL", method, shape: 0n, data: DATA });
}

function message(...frames: WsFrame[]): Uint8Array {
  const [only, ...rest] = encodeMessages(frames);
  if (only === undefined || rest.length > 0) throw new Error("the frames do not fit one message");
  return only;
}

const READING = 7;

function tapped(now: () => number = () => READING): { socket: FakeSocket; seen: TappedFrame[] } {
  const seen: TappedFrame[] = [];
  const Socket = tappedWebSocket((frame) => seen.push(frame), FakeSocket, now);
  const socket = new Socket("ws://host/rt", "pavia.1") as FakeSocket;
  socket.onmessage = () => {};
  return { socket, seen };
}

describe("tappedWebSocket", () => {
  it("leaves the socket to its base: constructor arguments, binaryType and protocol", () => {
    const { socket } = tapped();
    socket.binaryType = "arraybuffer";
    expect([socket.url, socket.protocols, socket.binaryType, socket.protocol]).toEqual([
      "ws://host/rt",
      "pavia.1",
      "arraybuffer",
      "pavia.1",
    ]);
  });

  it("reports a sent frame with its stream, type, size and method, and sends the same bytes", () => {
    const { socket, seen } = tapped();
    const bytes = message({ stream: 4, frame: call("greeting/hello") });
    socket.send(bytes);
    expect(socket.sent).toEqual([bytes]);
    expect(seen).toEqual([
      {
        direction: "sent",
        at: READING,
        stream: 4,
        type: "CALL",
        bytes: payloadLength(call("greeting/hello")),
        method: "greeting/hello",
        shape: 0n,
      },
    ]);
  });

  it("keeps the shape and exact deadline of a CALL", () => {
    const { socket, seen } = tapped();
    const deadline = 9_007_199_254_740_993n;
    const frame = toRawFrame({ type: "CALL", method: "lab/count", shape: 1n, deadline, data: DATA });
    socket.send(message({ stream: 2, frame }));
    expect(seen[0]).toMatchObject({ method: "lab/count", shape: 1n, deadline });
  });

  it.each([[9n, "FAILED_PRECONDITION"], [9_007_199_254_740_993n, "9007199254740993"]] as const)(
    "reports ERROR code %s without losing precision",
    (code, label) => {
      const { socket, seen } = tapped();
      const frame = toRawFrame({ type: "ERROR", code, msg: "failed", data: DATA });
      socket.deliver(message({ stream: 2, frame }));
      expect(seen[0]?.code).toBe(label);
    },
  );

  it("keeps credit on CREDIT alone", () => {
    const { socket, seen } = tapped();
    const credit = 9_007_199_254_740_993n;
    const item = toRawFrame({ type: "ITEM", data: DATA });
    socket.deliver(message(
      { stream: 2, frame: toRawFrame({ type: "CREDIT", credit }) },
      { stream: 2, frame: item },
    ));
    expect(seen[0]?.credit).toBe(credit);
    expect(seen[1]).toStrictEqual({
      direction: "received", at: READING, stream: 2, type: "ITEM", bytes: payloadLength(item),
    });
  });

  it("reports every frame of a message, each with its own stream", () => {
    const { socket, seen } = tapped();
    const end = toRawFrame({ type: "END" });
    socket.send(message({ stream: 2, frame: call("a/b") }, { stream: 2, frame: end }));
    expect(seen.map(({ stream, type }) => [stream, type])).toEqual([
      [2, "CALL"],
      [2, "END"],
    ]);
  });

  it("reports a received frame before the client's handler runs, and hands it the event unchanged", () => {
    const { socket, seen } = tapped();
    const order: string[] = [];
    const received: unknown[] = [];
    socket.onmessage = (event) => {
      order.push(`handler after ${seen.length} reported`);
      received.push(event.data);
    };
    const end = toRawFrame({ type: "END" });
    const bytes = message({ stream: 4, frame: end });
    socket.deliver(bytes);
    expect(order).toEqual(["handler after 1 reported"]);
    expect(received).toEqual([bytes]);
    expect(seen).toEqual([
      { direction: "received", at: READING, stream: 4, type: "END", bytes: payloadLength(end) },
    ]);
  });

  it("stamps every frame of one message with one reading of the clock", () => {
    let readings = 0;
    const { socket, seen } = tapped(() => ++readings);
    const end = toRawFrame({ type: "END" });
    socket.send(message({ stream: 2, frame: call("a/b") }, { stream: 2, frame: end }));
    expect(seen.map(({ at }) => at)).toEqual([1, 1]);
    expect(readings).toBe(1);
    socket.deliver(message({ stream: 2, frame: end }, { stream: 4, frame: end }));
    expect(seen.map(({ at }) => at)).toEqual([1, 1, 2, 2]);
    expect(readings).toBe(2);
    socket.deliver(Uint8Array.from([0, 1, 2]));
    expect(seen.map(({ at }) => at)).toEqual([1, 1, 2, 2, 3]);
    expect(readings).toBe(3);
  });

  it("gives back the handler the client set, and clears it with null", () => {
    const { socket } = tapped();
    const handler: Listener = () => {};
    socket.onmessage = handler;
    expect(socket.onmessage).toBe(handler);
    socket.onmessage = null;
    expect(socket.onmessage).toBeNull();
    expect(() => socket.deliver(message({ stream: 0, frame: toRawFrame({ type: "END" }) }))).not.toThrow();
  });

  it("shows a type outside the registry as its number, without a method", () => {
    const { socket, seen } = tapped();
    const unknown: RawFrame = { type: 0x7f, flags: 0, header: new Uint8Array(0), data: DATA };
    expect(Object.values(FrameType)).not.toContain(0x7f);
    socket.deliver(message({ stream: 6, frame: unknown }));
    expect(seen).toEqual([
      { direction: "received", at: READING, stream: 6, type: "127", bytes: payloadLength(unknown) },
    ]);
  });

  it("shows a frame whose header does not parse without its method and still reports the others", () => {
    const { socket, seen } = tapped();
    const broken: RawFrame = { type: FrameType.CALL, flags: 0, header: Uint8Array.from([0xff]), data: DATA };
    socket.deliver(message({ stream: 2, frame: broken }, { stream: 2, frame: toRawFrame({ type: "END" }) }));
    expect(seen[0]).toStrictEqual({
      direction: "received", at: READING, stream: 2, type: "CALL", bytes: payloadLength(broken),
    });
    expect(seen.map(({ type, method }) => [type, method])).toEqual([
      ["CALL", undefined],
      ["END", undefined],
    ]);
  });

  it("names the method of a NOTIFY", () => {
    const { socket, seen } = tapped();
    const notify = toRawFrame({ type: "NOTIFY", method: "callback/notice", data: DATA });
    socket.deliver(message({ stream: 0, frame: notify }));
    expect(seen.map(({ type, method }) => [type, method])).toEqual([["NOTIFY", "callback/notice"]]);
  });

  it("reports a message that does not split once as undecodable and still delivers it", () => {
    const { socket, seen } = tapped();
    const delivered: unknown[] = [];
    socket.onmessage = (event) => delivered.push(event.data);
    const garbage = Uint8Array.from([0, 1, 2]);
    socket.deliver(garbage);
    socket.deliver("text");
    expect(delivered).toEqual([garbage, "text"]);
    expect(seen).toEqual([
      { direction: "received", at: READING, stream: undefined, type: "undecodable", bytes: 3 },
      { direction: "received", at: READING, stream: undefined, type: "undecodable", bytes: 4 },
    ]);
  });

  it.each([
    { kind: "ArrayBuffer", data: Uint8Array.from([0, 1, 2]).buffer, bytes: 3 },
    { kind: "offset view", data: new Uint8Array(new ArrayBuffer(8), 2, 3), bytes: 3 },
    { kind: "Blob", data: new Blob(["abc"]), bytes: 3 },
    { kind: "value with no size", data: {}, bytes: 0 },
  ])("reports the byte count for an undecodable $kind", ({ data, bytes }) => {
    const { socket, seen } = tapped();
    socket.deliver(data);
    expect(seen).toEqual([{ direction: "received", at: READING, stream: undefined, type: "undecodable", bytes }]);
  });

  it("counts the UTF-8 bytes of incoming text messages", () => {
    const { socket, seen } = tapped();
    for (const text of ["A", "é", "界", "🌍", ""]) socket.deliver(text);
    expect(seen.map(({ type, bytes }) => [type, bytes])).toEqual([
      ["undecodable", 1],
      ["undecodable", 2],
      ["undecodable", 3],
      ["undecodable", 4],
      ["undecodable", 0],
    ]);
  });

  it("reports an outgoing message that does not split as undecodable and still sends it", () => {
    const { socket, seen } = tapped();
    const garbage = Uint8Array.from([0, 1, 2]);
    socket.send(garbage);
    expect(socket.sent).toEqual([garbage]);
    expect(seen).toEqual([
      { direction: "sent", at: READING, stream: undefined, type: "undecodable", bytes: 3 },
    ]);
  });
});

describe("RoundTrips", () => {
  const sent = (stream: number | undefined, at: number, type = "ITEM"): TappedFrame => ({
    direction: "sent",
    at,
    stream,
    type,
    bytes: 1,
  });
  const received = (stream: number | undefined, at: number, type = "ITEM"): TappedFrame => ({
    direction: "received",
    at,
    stream,
    type,
    bytes: 1,
  });

  it("times a received ITEM from the sent ITEM on the same stream, once", () => {
    const trips = new RoundTrips();
    trips.observe(sent(4, 100));
    trips.observe(received(4, 112.5));
    expect(trips.take()).toBe(12.5);
    expect(trips.take()).toBeUndefined();
  });

  it("pairs the items of a stream in the order they were sent", () => {
    const trips = new RoundTrips();
    trips.observe(sent(4, 0));
    trips.observe(sent(4, 10));
    trips.observe(received(4, 15));
    trips.observe(received(4, 40));
    expect(trips.take()).toBe(15);
    expect(trips.take()).toBe(30);
    expect(trips.take()).toBeUndefined();
  });

  it("keeps the streams apart and gives the times in the order received", () => {
    const trips = new RoundTrips();
    trips.observe(sent(4, 0));
    trips.observe(sent(6, 5));
    trips.observe(received(6, 9));
    trips.observe(received(4, 18));
    expect(trips.take()).toBe(4);
    expect(trips.take()).toBe(18);
  });

  it.each(["ERROR", "END", "RESULT"])(
    "forgets a stream's sent ITEMs when a received %s ends it, and pairs a new stream as before",
    (end) => {
      const trips = new RoundTrips();
      trips.observe(sent(4, 0));
      trips.observe(received(4, 5, end));
      trips.observe(received(4, 9));
      trips.observe(sent(6, 20));
      trips.observe(received(6, 23));
      expect(trips.take()).toBe(3);
      expect(trips.take()).toBeUndefined();
    },
  );

  it("keeps a stream's sent ITEMs when another stream ends with ERROR", () => {
    const trips = new RoundTrips();
    trips.observe(sent(4, 0));
    trips.observe(sent(6, 1));
    trips.observe(received(4, 5, "ERROR"));
    trips.observe(received(6, 8));
    expect(trips.take()).toBe(7);
  });

  it("keeps a stream's sent ITEMs when the page sends END", () => {
    const trips = new RoundTrips();
    trips.observe(sent(4, 0));
    trips.observe(sent(4, 1, "END"));
    trips.observe(received(4, 7));
    expect(trips.take()).toBe(7);
  });

  it("times only ITEM frames", () => {
    const trips = new RoundTrips();
    trips.observe(sent(4, 0, "CALL"));
    trips.observe(sent(4, 1, "END"));
    trips.observe(received(4, 7, "RESULT"));
    trips.observe(received(4, 8));
    expect(trips.take()).toBeUndefined();
  });

  it("has no time for a received ITEM nothing was sent for", () => {
    const trips = new RoundTrips();
    trips.observe(received(8, 3));
    expect(trips.take()).toBeUndefined();
  });

  it("has no time for a message that did not split", () => {
    const trips = new RoundTrips();
    trips.observe(sent(undefined, 1));
    trips.observe(received(undefined, 3));
    expect(trips.take()).toBeUndefined();
  });
});
