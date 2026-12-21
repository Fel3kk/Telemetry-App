import { describe, expect, it } from "vitest";
import { telemetryQueryErrorMessage } from "./telemetry-queries";

describe("telemetry query errors", () => {
  it("uses the message from structured PostgREST errors", () => {
    expect(telemetryQueryErrorMessage({ message: "Selected column does not exist." })).toBe(
      "Selected column does not exist.",
    );
  });

  it("preserves standard Error messages", () => {
    expect(telemetryQueryErrorMessage(new Error("Request failed."))).toBe("Request failed.");
  });
});
