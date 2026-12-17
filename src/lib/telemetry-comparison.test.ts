import { describe, expect, it } from "vitest";
import {
  compareLaps,
  comparisonChartDomain,
  comparisonDrivers,
  comparisonSummary,
  compoundSequence,
  formatComparisonChartValue,
  formatComparisonDelta,
  formatComparisonValue,
  metricValue,
  neutralizationOverlays,
  type ComparisonDriver,
} from "./telemetry-comparison";

describe("retained player and AI telemetry comparisons", () => {
  const you: ComparisonDriver = {
    name: "Piotr Feledziak",
    lap_history: [
      { lap: 1, lap_time: "1:30.000", fuel_kg: 32 },
      { lap: 3, lap_time: "1:31.000", tyre_wear: { FL: 60 } },
    ],
  };
  const rival: ComparisonDriver = {
    name: "Alonso",
    lap_history: [
      { lap: 1, lap_time: "1:31.000", fuel_kg: 33 },
      { lap: 2, lap_time: "1:30.000" },
      { lap: 3, lap_time: "1:29.000", tyre_wear: { FL: 80 } },
    ],
  };
  it("pairs recorded lap numbers rather than shifting missing laps", () => {
    expect(compareLaps(you, rival, "lap_time", false).map((r) => [r.lap, r.delta])).toEqual([
      [1, -1],
      [2, null],
      [3, 2],
    ]);
  });
  it("uses retained opponent fuel and tyre wear", () => {
    expect(compareLaps(you, rival, "fuel_kg", false)[0]?.delta).toBe(-1);
    expect(compareLaps(you, rival, "tyre_wear.FL", false)[2]?.delta).toBe(-20);
  });
  it("formats lap times, units, and metric deltas for display", () => {
    expect(formatComparisonValue(72.213, "lap_time")).toBe("1:12:213");
    expect(formatComparisonValue(60, "tyre_wear.FL")).toBe("60.00%");
    expect(formatComparisonDelta(-0.123, "lap_time")).toBe("-0.123 s");
    expect(formatComparisonChartValue(0.123, "delta")).toBe("+0.123 s");
  });
  it("keeps absent telemetry distinct from a recorded zero", () => {
    expect(metricValue({ lap: 1 }, "fuel_kg")).toBeNull();
    expect(metricValue({ lap: 1, fuel_kg: 0 }, "fuel_kg")).toBe(0);
  });
  it("excludes both comparison values when either driver pits or sees a safety car", () => {
    const p = { ...you, lap_history: [{ lap: 1, lap_time: "1:30.000", pit_status: 1 }] };
    expect(compareLaps(p, rival, "lap_time", true)[0]?.delta).toBeNull();
    expect(compareLaps(p, rival, "lap_time", false)[0]?.delta).toBe(-1);
    expect(
      compareLaps(
        { ...p, lap_history: [{ lap: 1, lap_time: "1:30.000", sc_status: 2 }] },
        rival,
        "lap_time",
        true,
      )[0]?.excluded,
    ).toBe(true);
  });
  it("omits safety car, VSC, and red-flag laps while retaining clean comparisons", () => {
    const player: ComparisonDriver = {
      name: "Player",
      lap_history: [
        { lap: 1, lap_time: "1:30.000", sc_status: 1 },
        { lap: 2, lap_time: "3:20.000", sc_status: 2 },
        { lap: 3, lap_time: "4:00.000", sc_status: 3 },
        { lap: 4, lap_time: "1:30.000", sc_status: 0 },
      ],
    };
    const opponent: ComparisonDriver = {
      name: "Opponent",
      lap_history: [
        { lap: 1, lap_time: "1:31.000" },
        { lap: 2, lap_time: "3:21.000" },
        { lap: 3, lap_time: "4:01.000" },
        { lap: 4, lap_time: "1:31.000" },
      ],
    };

    const rows = compareLaps(player, opponent, "lap_time", true);
    expect(rows.slice(0, 3).map((row) => [row.excluded, row.player, row.rival])).toEqual([
      [true, null, null],
      [true, null, null],
      [true, null, null],
    ]);
    expect(rows[3]?.delta).toBe(-1);
  });
  it("builds distinct per-lap overlays for recorded SC, VSC, and red-flag statuses", () => {
    const player: ComparisonDriver = {
      name: "Player",
      lap_history: [
        { lap: 1, lap_time: "1:30.000", sc_status: 1 },
        { lap: 2, lap_time: "1:30.000", sc_status: 2 },
        { lap: 3, lap_time: "1:30.000", sc_status: "RED_FLAG" },
        { lap: 4, lap_time: "1:30.000", sc_status: "Safety Car" },
        { lap: 5, lap_time: "1:30.000", sc_status: "SC" },
        { lap: 6, lap_time: "1:30.000", sc_status: "yellow" },
      ],
    };
    const rival: ComparisonDriver = {
      name: "Rival",
      lap_history: [
        { lap: 1, lap_time: "1:31.000", sc_status: 1 },
        { lap: 2, lap_time: "1:31.000" },
        { lap: 3, lap_time: "1:31.000", sc_status: 3 },
        { lap: 4, lap_time: "1:31.000", sc_status: "SAFETY_CAR" },
        { lap: 5, lap_time: "1:31.000" },
        { lap: 6, lap_time: "1:31.000" },
      ],
    };

    expect(neutralizationOverlays(compareLaps(player, rival, "lap_time", false))).toEqual([
      { startLap: 1, endLap: 1, status: "SC" },
      { startLap: 2, endLap: 2, status: "VSC" },
      { startLap: 3, endLap: 3, status: "Red flag" },
      { startLap: 4, endLap: 5, status: "SC" },
    ]);
  });
  it("uses clean laps for graph bounds while retaining flagged laps in comparison data", () => {
    const player: ComparisonDriver = {
      name: "Player",
      lap_history: [
        { lap: 1, lap_time: "1:30.000" },
        { lap: 2, lap_time: "3:20.000", sc_status: 1 },
        { lap: 3, lap_time: "4:00.000", sc_status: 3 },
      ],
    };
    const opponent: ComparisonDriver = {
      name: "Opponent",
      lap_history: [
        { lap: 1, lap_time: "1:31.000" },
        { lap: 2, lap_time: "2:30.000" },
        { lap: 3, lap_time: "2:40.000" },
      ],
    };
    const rows = compareLaps(player, opponent, "lap_time", false);

    expect(rows.map((row) => [row.player, row.rival, row.delta])).toEqual([
      [90, 91, -1],
      [200, 150, 50],
      [240, 160, 80],
    ]);
    expect(comparisonChartDomain(rows, "lap_time")).toEqual([89.75, 91.25]);
    expect(comparisonChartDomain(rows, "delta")).toEqual([-1.1, 0.1]);
  });
  it("excludes invalid, in, out, and immediately post-pit laps in clean-lap mode", () => {
    const flagged: ComparisonDriver = {
      name: "Flagged",
      lap_history: [
        { lap: 1, lap_time: "1:30.000", is_valid: false },
        { lap: 2, lap_time: "1:30.000", in_lap: true },
        { lap: 3, lap_time: "1:30.000", out_lap: true },
        { lap: 4, lap_time: "1:30.000", pit_status: 1 },
        { lap: 5, lap_time: "1:30.000" },
      ],
    };
    const rows = compareLaps(flagged, rival, "lap_time", true);
    expect(rows.map((row) => row.excluded)).toEqual([true, true, true, true, true]);
  });
  it("summarizes paired laps and best-lap gap without shifting unmatched laps", () => {
    const player: ComparisonDriver = {
      name: "Player",
      lap_history: [
        { lap: 1, lap_time: "1:10.000" },
        { lap: 3, lap_time: "1:11.000" },
      ],
    };
    const opponent: ComparisonDriver = {
      name: "Opponent",
      lap_history: [
        { lap: 1, lap_time: "1:11.000" },
        { lap: 2, lap_time: "1:10.500" },
        { lap: 3, lap_time: "1:12.000" },
      ],
    };
    expect(comparisonSummary(compareLaps(player, opponent, "lap_time", false))).toEqual({
      pairedLaps: 2,
      fasterLaps: 2,
      slowerLaps: 0,
      averageDelta: -1,
      bestLapGap: -0.5,
    });
  });
  it("prefers complete opponent telemetry over race-story timing fallbacks", () => {
    const drivers = comparisonDrivers({
      id: "s",
      driver_name: you.name,
      track_name: "Zandvoort",
      category: "Race",
      lap_history: you.lap_history,
      other_driver_lap_histories: [rival],
      race_story: { driver_lap_times: [{ name: rival.name, laps: [{ ms: 120000 }] }] },
    });
    expect(drivers[1]?.lap_history[0]?.fuel_kg).toBe(33);
    expect(rival.lap_history).toHaveLength(3);
  });
  it("ignores malformed optional telemetry in a standings-only session", () => {
    const session = JSON.parse(
      JSON.stringify({
        id: "standings-only",
        driver_name: "Player",
        category: "Race",
        track_name: "Melbourne",
        starting_position: null,
        finishing_position: 1,
        lap_history: [],
        other_driver_lap_histories: [
          null,
          { name: "Rival", lap_history: null },
          { name: "No lap history" },
          { name: "Recorded rival", lap_history: [null, { lap: 1, lap_time: "1:30.000" }] },
        ],
        race_story: {
          classification: [null, { name: "Player", position: 1 }],
          driver_lap_times: [null, { name: "Rival", laps: null }, { name: "Missing laps" }],
        },
      }),
    );

    expect(comparisonDrivers(session)).toEqual([
      {
        name: "Recorded rival",
        lap_history: [{ lap: 1, lap_time: "1:30.000" }],
        position: undefined,
        grid_position: undefined,
      },
    ]);
  });
  it("ignores non-array driver histories and missing race-story laps", () => {
    const session = JSON.parse(
      JSON.stringify({
        id: "malformed",
        driver_name: "Player",
        category: "Race",
        track_name: "Melbourne",
        lap_history: null,
        other_driver_lap_histories: {},
        race_story: { driver_lap_times: [{ name: "Rival" }] },
      }),
    );

    expect(comparisonDrivers(session)).toEqual([]);
  });
  it("skips null and incomplete lap items in comparison and compound helpers", () => {
    const player = JSON.parse(
      JSON.stringify({
        name: "Player",
        lap_history: [
          null,
          { lap: null, current_tyre_compound: "Wet" },
          { lap: 2, lap_time: "1:30.000", current_tyre_compound: "Soft" },
        ],
      }),
    );
    const rival = JSON.parse(JSON.stringify({ name: "Rival", lap_history: null }));

    expect(
      compareLaps(player, rival, "lap_time", false).map((row) => [row.lap, row.player]),
    ).toEqual([[2, 90]]);
    expect(compoundSequence(player)).toEqual(["Soft"]);
    expect(compoundSequence(rival)).toEqual([]);
  });
});
