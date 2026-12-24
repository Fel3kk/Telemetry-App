import { describe, expect, it } from "vitest";
import { telemetryFileError } from "./telemetry-upload-validation";

describe("telemetry upload validation", () => {
  it("accepts supported, non-empty files up to 40 MB", () => {
    expect(telemetryFileError("race.JSON", 40 * 1024 * 1024)).toBe("");
    expect(telemetryFileError("practice.jsonl", 1024)).toBe("");
    expect(telemetryFileError("race.pngt", 1024)).toBe("");
  });

  it("rejects unsupported, empty, and oversized files", () => {
    expect(telemetryFileError("race.csv", 1024)).toContain(".json");
    expect(telemetryFileError("race.json", 0)).toContain("empty");
    expect(telemetryFileError("race.json", 40 * 1024 * 1024 + 1)).toContain("40 MB");
  });
});
