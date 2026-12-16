import { describe, expect, it } from "vitest";
import { refuseForeignOrigin } from "examples-page/testing/vite-config";

describe("the /rt proxy", () => {
  it.each(["http://127.0.0.1:4173", "http://localhost:4173"])("forwards %s", (origin) => {
    expect(refuseForeignOrigin({ headers: { origin }, socket: { localPort: 4173 } })).toBeUndefined();
  });

  it.each([
    {},
    { origin: "" },
    { origin: "http://127.0.0.1:4174" },
    { origin: "http://example.com" },
    { origin: "https://127.0.0.1:4173" },
    { origin: "http://127.0.0.1:4173/x" },
    { origin: "null" },
  ])("refuses headers %j", (headers) => {
    expect(refuseForeignOrigin({ headers, socket: { localPort: 4173 } })).toBe(false);
  });

  it("refuses an origin when the socket has no local port", () => {
    expect(refuseForeignOrigin({ headers: { origin: "http://localhost:undefined" }, socket: {} })).toBe(false);
  });
});
