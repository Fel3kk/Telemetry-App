import { describe, expect, it } from "vitest";
import {
  coverage,
  ersModePresentation,
  ersSegmentsFromTelemetry,
  ersTelemetrySlotId,
  isDefaultErsModeName,
  projectOnLine,
  segmentSpan,
  sliceLine,
  nudge,
  isMapTap,
  isValidTrackNote,
  throttleGradientColor,
  throttleLiftSegmentsFromTelemetry,
} from "./ers-map";

// A square on a 1080x608 map scaled so every side has equal real length.
const h = 0.4;
const w = h * (608 / 1080);
const SQUARE = [
  { x: 0.3, y: 0.3 },
  { x: 0.3 + w, y: 0.3 },
  { x: 0.3 + w, y: 0.3 + h },
  { x: 0.3, y: 0.3 + h },
];

describe("ERS map geometry", () => {
  it("uses the requested labels for telemetry-generated ERS modes", () => {
    expect([0, 1, 2, 3].map((mode) => ersModePresentation(mode).name)).toEqual([
      "None",
      "Medium",
      "Hotlap",
      "Boost",
    ]);
    expect(isDefaultErsModeName(1, "Medium · Mode 1")).toBe(true);
    expect(isDefaultErsModeName(1, "My custom label")).toBe(false);
  });

  it("maps the full throttle trace onto lap distance and clamps full throttle to the 99% gradient", () => {
    const segments = throttleLiftSegmentsFromTelemetry({
      timeSeconds: [0, 20, 40, 60, 80],
      speedsKmph: Array(5).fill(202.5),
      throttlePercent: [100, 10, 50, 100, 100],
      lapTimeSeconds: 80,
      trackLengthM: 4500,
    });

    expect(segments).toEqual([
      { throttlePercent: 10, start: 0.25, end: 0.5 },
      { throttlePercent: 50, start: 0.5, end: 0.75 },
      { throttlePercent: 99, start: 0.75, end: 0.25 },
    ]);
    expect(throttleGradientColor(0)).toBe("#00e5ff");
    expect(throttleGradientColor(50)).toBe("#ffe600");
    expect(throttleGradientColor(99)).toBe("#ff1744");
  });

  it("rejects throttle samples outside the recorded input range", () => {
    expect(() =>
      throttleLiftSegmentsFromTelemetry({
        timeSeconds: [0, 40, 80],
        speedsKmph: [202.5, 202.5, 202.5],
        throttlePercent: [0, 101, 100],
        lapTimeSeconds: 80,
        trackLengthM: 4500,
      }),
    ).toThrow("invalid throttle samples");
  });

  it("uses a stable slot identity for the same telemetry session, driver, and lap", () => {
    const first = ersTelemetrySlotId("race", "session-123", 4, 8);
    expect(ersTelemetrySlotId("race", "session-123", 4, 8)).toBe(first);
    expect(ersTelemetrySlotId("quali", "session-123", 4, 8)).not.toBe(first);
    expect(ersTelemetrySlotId("race", "session-123", 4, 9)).not.toBe(first);
  });

  it("does not paint when a finger scrolls across the map", () => {
    expect(isMapTap({ x: 100, y: 100 }, { x: 104, y: 103 })).toBe(true);
    expect(isMapTap({ x: 100, y: 100 }, { x: 100, y: 140 })).toBe(false);
  });
  it("measures a segment that wraps past the finish line", () => {
    expect(segmentSpan(0.9, 0.1)).toBeCloseTo(0.2, 6);
    expect(segmentSpan(0.2, 0.5)).toBeCloseTo(0.3, 6);
    expect(segmentSpan(0, 1)).toBe(1);
  });

  it("converts telemetry modes to distance-aligned sections and joins across the finish", () => {
    const segments = ersSegmentsFromTelemetry({
      timeSeconds: [0, 10, 20, 30, 40, 50, 60, 70, 80],
      speedsKmph: Array(9).fill(202.5),
      modes: [1, 2, 2, 2, 2, 2, 2, 1, 1],
      lapTimeSeconds: 80,
      trackLengthM: 4500,
    });

    expect(segments).toHaveLength(2);
    expect(segments.find((segment) => segment.mode === 1)).toMatchObject({
      start: expect.any(Number),
      end: expect.any(Number),
    });
    const wrapping = segments.find((segment) => segment.mode === 1);
    expect(wrapping?.start).toBeGreaterThan(0.8);
    expect(wrapping?.end).toBeLessThan(0.2);
    expect(segmentSpan(wrapping!.start, wrapping!.end)).toBeGreaterThan(0.2);
  });

  it("covers a full lap when the ERS mode never changes", () => {
    const segments = ersSegmentsFromTelemetry({
      timeSeconds: [0, 40, 80],
      speedsKmph: [202.5, 202.5, 202.5],
      modes: [0, 0, 0],
      lapTimeSeconds: 80,
      trackLengthM: 4500,
    });

    expect(segments).toEqual([{ mode: 0, start: 0, end: 1 }]);
    expect(segmentSpan(segments[0]!.start, segments[0]!.end)).toBe(1);
    const fullLap = segments[0]!;
    expect(
      coverage([
        { id: "full", colorId: "mode-0", start: fullLap.start, end: fullLap.end },
      ])["mode-0"],
    ).toBeCloseTo(1, 12);
  });

  it("rejects telemetry whose distance does not match the track", () => {
    expect(() =>
      ersSegmentsFromTelemetry({
        timeSeconds: [0, 40, 80],
        speedsKmph: [100, 100, 100],
        modes: [0, 1, 1],
        lapTimeSeconds: 80,
        trackLengthM: 4500,
      }),
    ).toThrow("does not match this track");
  });

  it("accepts repeated millisecond timestamps as zero-distance samples", () => {
    expect(() =>
      ersSegmentsFromTelemetry({
        timeSeconds: [0, 0, 10, 10, 20, 20],
        speedsKmph: [216, 216, 216, 216, 216, 216],
        modes: [0, 1, 1, 2, 2, 0],
        lapTimeSeconds: 20,
        trackLengthM: 1200,
      }),
    ).not.toThrow();
  });

  it("snaps a tap onto the racing line and reports lap progress", () => {
    const corner = projectOnLine(SQUARE, { x: 0.3 + w, y: 0.3 });
    expect(corner.progress).toBeCloseTo(0.25, 3);
    const mid = projectOnLine(SQUARE, { x: 0.3 + w + 0.01, y: 0.3 + h / 2 });
    expect(mid.progress).toBeCloseTo(0.375, 3);
  });

  it("follows the line through corners and across S/F", () => {
    const path = sliceLine(SQUARE, 0.875, 0.125);
    expect(path[0].x).toBeCloseTo(0.3, 4);
    expect(path.some((p) => p.x === SQUARE[0].x && p.y === SQUARE[0].y)).toBe(true);
    expect(path.at(-1)?.x).toBeCloseTo(0.3 + w / 2, 4);
  });

  it("lets a later segment paint over an earlier one", () => {
    const c = coverage([
      { id: "a", colorId: "green", start: 0, end: 0.5 },
      { id: "b", colorId: "blue", start: 0.4, end: 0.6 },
    ]);
    expect(c.green).toBeCloseTo(0.4, 2);
    expect(c.blue).toBeCloseTo(0.2, 2);
    expect(c[""]).toBeCloseTo(0.4, 2);
  });

  it("wraps nudged pins around the lap", () => {
    expect(nudge(0.998, 0.005)).toBeCloseTo(0.003, 4);
    expect(nudge(0.001, -0.005)).toBeCloseTo(0.996, 4);
  });

  it("accepts only notes with a valid lap location and readable text", () => {
    expect(isValidTrackNote({ id: "n1", progress: 0.5, text: "Brake early" })).toBe(true);
    expect(isValidTrackNote({ id: "n2", progress: 1.1, text: "Outside lap" })).toBe(false);
    expect(isValidTrackNote({ id: "n3", progress: 0.2, text: "  " })).toBe(false);
  });
});
