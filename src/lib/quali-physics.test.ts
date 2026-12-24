import { describe, expect, it } from "vitest";
import {
  cornerTimeDeltas,
  cornerSpeedCap,
  createRecordedPositionTrace,
  createRecordedSpeedTrace,
  estimateCornerRadii,
  liveDelta,
  PROFILE_VERSION,
  progressAtRecordedPosition,
  progressAtTime,
  simulationFingerprint,
  solveSpeedProfile,
  speedAtTime,
  timeAtProgress,
  type SpeedProfile,
} from "./quali-physics";
import { sharedRacingLine } from "./racing-lines";

const line = [
  { x: 0.1, y: 0.15 },
  { x: 0.9, y: 0.15 },
  { x: 0.9, y: 0.85 },
  { x: 0.1, y: 0.85 },
];
const driver = {
  name: "Piotr",
  position: 2,
  lap: 90,
  sectors: [25, 30, 35] as [number, number, number],
};
describe("qualifying physics", () => {
  it("distinguishes tight corners from gentle bends", () => {
    const topSpeed = 315 / 3.6;
    const tight = cornerSpeedCap(100, topSpeed);
    const medium = cornerSpeedCap(450, topSpeed);
    const gentle = cornerSpeedCap(950, topSpeed);
    expect(tight).toBeLessThan(medium);
    expect(medium).toBeLessThan(gentle);
    expect(medium / gentle).toBeLessThan(0.9);
    expect(gentle / tight).toBeGreaterThan(2.8);
    expect(gentle / topSpeed).toBeGreaterThan(0.8);
  });
  it("preserves straight-line speed and caps corner speeds", () => {
    const profile = solveSpeedProfile(line, { ...driver, lap: 75 }, "zandvoort");
    expect(profile.points).toHaveLength(120);
    expect(Math.min(...profile.caps)).toBeGreaterThanOrEqual(65);
    const apexCaps = profile.caps.filter((_, i) => profile.radii[i] <= 1200);
    expect(apexCaps.length).toBeGreaterThan(0);
    expect(Math.max(...apexCaps)).toBeLessThanOrEqual(290);
    expect(Math.max(...profile.speeds)).toBeGreaterThanOrEqual(315);
    expect(Math.max(...profile.speeds)).toBeLessThanOrEqual(345);
  });
  it("uses lower peak speeds on a circuit geometry without long straights", () => {
    const roundLine = Array.from({ length: 120 }, (_, i) => ({
      x: 0.5 + 0.2 * Math.cos((i * Math.PI) / 60),
      y: 0.5 + ((0.2 * 1080) / 608) * Math.sin((i * Math.PI) / 60),
    }));
    const straights = solveSpeedProfile(line, { ...driver, lap: 75 }, "zandvoort");
    const round = solveSpeedProfile(roundLine, driver, "zandvoort");
    expect(Math.max(...straights.speeds)).toBeGreaterThanOrEqual(315);
    expect(Math.max(...round.speeds)).toBeLessThan(315);
  });
  it("solves a calibrated published racing line to the uploaded lap time", () => {
    const profile = solveSpeedProfile(
      sharedRacingLine("zandvoort"),
      { ...driver, lap: 75 },
      "zandvoort",
    );
    expect(profile.lap).toBeCloseTo(75, 2);
    expect(Math.max(...profile.speeds)).toBeGreaterThanOrEqual(315);
    expect(Math.max(...profile.speeds)).toBeLessThanOrEqual(345);
  });
  it("matches the official lap without sector-wide time dilation", () => {
    const p = solveSpeedProfile(line, driver, "zandvoort");
    expect(p.times).toHaveLength(121);
    expect(p.lap).toBeCloseTo(driver.lap, 2);
    expect(timeAtProgress(p, 1)).toBeCloseTo(driver.lap, 2);
    expect(p.times[40]).not.toBeCloseTo(driver.sectors[0], 1);
    expect(p.times[80] - p.times[40]).not.toBeCloseTo(driver.sectors[1], 1);
  });
  it("keeps the velocity curve continuous across sector boundaries", () => {
    const p = solveSpeedProfile(line, driver, "zandvoort");
    // A local corner can require real braking at an arbitrary sector boundary.
    // Test continuous distance/time interpolation, not equal adjacent speeds.
    for (const index of [40, 80, 120]) {
      const boundary = p.times[index];
      if (boundary === undefined) throw new Error("Missing boundary timing");
      expect(
        Math.abs(progressAtTime(p, boundary) - progressAtTime(p, boundary - 0.001)),
      ).toBeLessThan(0.0001);
      expect(timeAtProgress(p, progressAtTime(p, boundary - 0.001))).toBeCloseTo(
        boundary - 0.001,
        8,
      );
    }
    expect(progressAtTime(p, -1)).toBe(0);
    expect(progressAtTime(p, 1)).toBeGreaterThan(progressAtTime(p, 0));
    expect(progressAtTime(p, 100)).toBe(1);
  });
  it("varies movement pace through acceleration and braking and inverts it consistently", () => {
    const p = solveSpeedProfile(line, driver, "zandvoort");
    const minSpeed = Math.min(...p.speeds);
    const maxSpeed = Math.max(...p.speeds);
    expect(maxSpeed / minSpeed).toBeGreaterThan(1.8);
    const acceleratingIndex = p.speeds.findIndex(
      (value, i) => p.speeds[(i + 1) % p.speeds.length] > value + 1,
    );
    expect(acceleratingIndex).toBeGreaterThanOrEqual(0);
    const time = (p.times[acceleratingIndex] + p.times[acceleratingIndex + 1]) / 2;
    expect(progressAtTime(p, time)).toBeLessThan((acceleratingIndex + 0.5) / p.speeds.length);
    expect(timeAtProgress(p, progressAtTime(p, time))).toBeCloseTo(time, 8);

    const segmentMeans = p.speeds.map(
      (value, i) => (value + p.speeds[(i + 1) % p.speeds.length]) / 2,
    );
    const fastIndex = segmentMeans.indexOf(Math.max(...segmentMeans));
    const slowIndex = segmentMeans.indexOf(Math.min(...segmentMeans));
    const distanceInTime = (index: number) => {
      const midpoint = (p.times[index] + p.times[index + 1]) / 2;
      return progressAtTime(p, midpoint + 0.05) - progressAtTime(p, midpoint - 0.05);
    };
    expect(distanceInTime(fastIndex)).toBeGreaterThan(distanceInTime(slowIndex) * 1.5);
  });
  it("reads local tight bends rather than spanning neighboring corners", () => {
    const radii = estimateCornerRadii(sharedRacingLine("zandvoort"), 4259);
    expect(Math.min(...radii)).toBeLessThan(90);
    expect(radii.filter((r) => r < 150).length).toBeGreaterThan(8);
    expect(radii[0]).toBeGreaterThan(1200);
  });
  it("retains separate chicane apexes and does not slow the whole final straight", () => {
    const profile = solveSpeedProfile(
      sharedRacingLine("zandvoort"),
      { ...driver, lap: 75 },
      "zandvoort",
    );
    expect(profile.corners.length).toBeGreaterThan(9);
    expect(profile.speeds[119]).toBeGreaterThan(250);
    expect(Math.abs(profile.speeds[0] - profile.speeds[119])).toBeLessThan(15);
  });
  it("preserves the published calibration when deriving curvature", () => {
    const source = sharedRacingLine("zandvoort");
    const before = JSON.stringify(source);
    estimateCornerRadii(source, 4259);
    expect(JSON.stringify(source)).toBe(before);
  });
  it("invalidates only for a different session, line or official timing", () => {
    const key = simulationFingerprint("zandvoort", "q3", line, [driver]);
    expect(simulationFingerprint("zandvoort", "q3", [...line], [driver])).toBe(key);
    expect(simulationFingerprint("zandvoort", "q2", line, [driver])).not.toBe(key);
    expect(simulationFingerprint("zandvoort", "q3", line.slice(1), [driver])).not.toBe(key);
    expect(simulationFingerprint("zandvoort", "q3", line, [{ ...driver, lap: 91 }])).not.toBe(key);
    expect(
      simulationFingerprint("zandvoort", "q3", line, [{ ...driver, sectors: [26, 29, 35] }]),
    ).not.toBe(key);
  });
  it("uses each driver's recorded speed ceiling in the same lap geometry", () => {
    const lowDrag = solveSpeedProfile(
      sharedRacingLine("zandvoort"),
      { ...driver, lap: 69.232, topSpeedKmph: 341.3, speedSource: "speed-trap" },
      "zandvoort",
    );
    const highDownforce = solveSpeedProfile(
      sharedRacingLine("zandvoort"),
      { ...driver, lap: 69.232, topSpeedKmph: 325.8, speedSource: "speed-trap" },
      "zandvoort",
    );
    expect(Math.max(...lowDrag.speeds)).toBeGreaterThan(Math.max(...highDownforce.speeds));
    expect(lowDrag.lap).toBeCloseTo(69.232, 2);
    expect(highDownforce.lap).toBeCloseTo(69.232, 2);
    expect(progressAtTime(lowDrag, 30)).not.toBeCloseTo(progressAtTime(highDownforce, 30), 5);
  });
  it("resamples recorded PNGT speed by integrated distance and replays its timing", () => {
    const trace = createRecordedSpeedTrace({
      timeSeconds: [10, 45, 80],
      speedsKmph: [216, 216, 216],
      lapSeconds: 70,
      trackLengthM: 4200,
      lapNumber: 3,
      sessionUid: "session-uid",
    });
    expect(trace).not.toBeNull();
    if (!trace) throw new Error("Expected a valid recorded speed trace.");
    expect(trace.times).toHaveLength(121);
    expect(trace.times[0]).toBe(0);
    expect(trace.times[120]).toBe(70);
    expect(trace.speeds).toHaveLength(120);
    expect(trace.speeds.every((speed) => speed === 216)).toBe(true);

    const profile = solveSpeedProfile(
      line,
      { ...driver, lap: 70, recordedSpeedTrace: trace },
      "zandvoort",
    );
    expect(profile.source).toBe("telemetry");
    expect(profile.distance).toBe(4200);
    expect(progressAtTime(profile, 35)).toBeCloseTo(0.5, 6);
    expect(timeAtProgress(profile, 0.5)).toBeCloseTo(35, 6);
    expect(speedAtTime(profile, 35)).toBeCloseTo(216, 6);
  });
  it("maps recorded lap distance to normalized line progress and rejects incomplete traces", () => {
    const input = {
      timeSeconds: [10, 11, 12],
      lapDistanceM: [100, 2200, 4300],
      lapSeconds: 2,
      trackLengthM: 4200,
      lapNumber: 1,
      sessionUid: "session-uid",
    };
    const trace = createRecordedPositionTrace(input);
    expect(trace).not.toBeNull();
    if (!trace) throw new Error("Expected a complete recorded position trace.");
    expect(trace.times).toHaveLength(121);
    expect(progressAtRecordedPosition(trace, 0)).toBe(0);
    expect(progressAtRecordedPosition(trace, 1)).toBeCloseTo(0.5, 6);
    expect(progressAtRecordedPosition(trace, 2)).toBe(1);
    expect(createRecordedPositionTrace({ ...input, lapDistanceM: [100, 4300, 4200] })).toBeNull();
    expect(
      simulationFingerprint("silverstone", "q3", line, [
        { ...driver, recordedPositionTrace: trace },
      ]),
    ).not.toBe(simulationFingerprint("silverstone", "q3", line, [driver]));
  });
  it("rejects recorded speed that disagrees with lap time or track distance", () => {
    const input = {
      timeSeconds: [0, 35, 70],
      speedsKmph: [216, 216, 216],
      lapSeconds: 70,
      trackLengthM: 4200,
      lapNumber: 1,
      sessionUid: "session-uid",
    };
    expect(createRecordedSpeedTrace({ ...input, lapSeconds: 80 })).toBeNull();
    expect(createRecordedSpeedTrace({ ...input, trackLengthM: 9000 })).toBeNull();
  });
  it("reports time lost through curvature-defined corner windows", () => {
    const radii = Array.from({ length: 120 }, (_, i) => (i >= 28 && i <= 32 ? 100 : 1500));
    const base: SpeedProfile = {
      version: PROFILE_VERSION,
      lap: 120,
      times: Array.from({ length: 121 }, (_, i) => i),
      speeds: Array(120).fill(100),
      points: Array.from({ length: 120 }, () => ({ x: 0.5, y: 0.5 })),
      radii,
      caps: Array(120).fill(200),
      corners: [30],
      distance: 12000,
      source: "physics",
    };
    const slower = {
      ...base,
      lap: 120.5,
      times: Array.from({ length: 121 }, (_, i) => i + (i >= 33 ? 0.5 : 0)),
    };
    expect(cornerTimeDeltas(slower, base)).toEqual([{ corner: 30, deltaSeconds: 0.5 }]);
    expect(cornerTimeDeltas(base, slower)).toEqual([{ corner: 30, deltaSeconds: -0.5 }]);
  });
  it("reports both gains and losses when corner pace differs within a lap", () => {
    const radii = Array.from({ length: 120 }, (_, i) =>
      (i >= 28 && i <= 32) || (i >= 88 && i <= 92) ? 100 : 1500,
    );
    const base: SpeedProfile = {
      version: PROFILE_VERSION,
      lap: 120,
      times: Array.from({ length: 121 }, (_, i) => i),
      speeds: Array(120).fill(100),
      points: Array.from({ length: 120 }, () => ({ x: 0.5, y: 0.5 })),
      radii,
      caps: Array(120).fill(200),
      corners: [30, 90],
      distance: 12000,
      source: "physics",
    };
    const mixedPace = {
      ...base,
      times: Array.from({ length: 121 }, (_, i) =>
        i <= 28 ? i : i <= 33 ? 28 + (i - 28) * 1.1 : i <= 93 ? 33.5 + (i - 33) * (59.5 / 60) : i,
      ),
    };
    const deltas = cornerTimeDeltas(mixedPace, base);
    expect(deltas).toHaveLength(2);
    expect(deltas[0]!.deltaSeconds).toBeGreaterThan(0);
    expect(deltas[1]!.deltaSeconds).toBeLessThan(0);
  });
  it("reports live speed and same-point delta throughout playback", () => {
    const player = solveSpeedProfile(
      sharedRacingLine("zandvoort"),
      { ...driver, lap: 69.666, topSpeedKmph: 341.3 },
      "zandvoort",
    );
    const rival = solveSpeedProfile(
      sharedRacingLine("zandvoort"),
      { ...driver, lap: 69.232, topSpeedKmph: 337 },
      "zandvoort",
    );
    expect(liveDelta(0, player, rival)).toBe(0);
    expect(liveDelta(35, player, rival)).toBeGreaterThan(0.1);
    expect(liveDelta(35, player, rival)).toBeLessThan(0.434);
    expect(liveDelta(69.666, player, rival)).toBeCloseTo(0.434, 3);
    expect(speedAtTime(player, 0)).toBeGreaterThanOrEqual(65);
    expect(speedAtTime(player, 30)).toBeGreaterThan(65);
    expect(speedAtTime(player, 69.666)).toBeLessThanOrEqual(341.3);
  });
  it("invalidates cached playback when recorded speed or provenance changes", () => {
    const original = simulationFingerprint("zandvoort", "q3", line, [driver]);
    expect(
      simulationFingerprint("zandvoort", "q3", line, [
        { ...driver, topSpeedKmph: 341.3, speedSource: "speed-trap" },
      ]),
    ).not.toBe(original);
    expect(
      simulationFingerprint("zandvoort", "q3", line, [
        { ...driver, topSpeedKmph: 341.3, speedSource: "telemetry" },
      ]),
    ).not.toBe(
      simulationFingerprint("zandvoort", "q3", line, [
        { ...driver, topSpeedKmph: 341.3, speedSource: "speed-trap" },
      ]),
    );
    const trace = createRecordedSpeedTrace({
      timeSeconds: [0, 35, 70],
      speedsKmph: [216, 216, 216],
      lapSeconds: 70,
      trackLengthM: 4200,
      lapNumber: 3,
      sessionUid: "session-uid",
    });
    if (!trace) throw new Error("Expected a valid recorded speed trace.");
    const traced = simulationFingerprint("zandvoort", "q3", line, [
      { ...driver, lap: 70, recordedSpeedTrace: trace },
    ]);
    expect(traced).not.toBe(original);
    expect(
      simulationFingerprint("zandvoort", "q3", line, [
        {
          ...driver,
          lap: 70,
          recordedSpeedTrace: { ...trace, sessionUid: "another-session" },
        },
      ]),
    ).not.toBe(traced);
    expect(
      simulationFingerprint("zandvoort", "q3", line, [
        {
          ...driver,
          lap: 70,
          recordedSpeedTrace: {
            ...trace,
            speeds: trace.speeds.map((speed, index) => (index === 60 ? speed - 1 : speed)),
          },
        },
      ]),
    ).not.toBe(traced);
  });
  it("rejects collapsed geometry", () => {
    expect(() =>
      solveSpeedProfile(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
        driver,
        "zandvoort",
      ),
    ).toThrow("usable length");
  });
});
