import { StatusCode, StatusError } from "@pavia/client";
import { expect, it } from "vitest";
import { LabCountError, LabEchoError, LabSumError, LabWaitError } from "../src/contract.js";

it("preserves the typed item count on every call shape", () => {
  const error = new StatusError(StatusCode.FAILED_PRECONDITION, "requested", { detail: { items: 3 } });
  for (const method of [LabWaitError, LabCountError, LabSumError, LabEchoError]) {
    expect(method.from(error).detail?.items).toBe(3);
  }
});
