import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("../components/f1/analyzer/engine.js", import.meta.url),
  "utf8",
);
const helperStart = source.indexOf("function normalizeFuelKg(");
const builderStart = source.indexOf("function buildDriverLapHistory(", helperStart);
const builderEnd = source.indexOf("// Keep speed provenance", builderStart);
const fuelHelpers = vm.runInNewContext(
  `${source.slice(helperStart, builderStart)}${source.slice(builderStart, builderEnd)}
    ({ normalizeFuelKg, fuelConsumedBetween, buildDriverLapHistory })`,
) as {
  normalizeFuelKg: (value: unknown) => number | null;
  fuelConsumedBetween: (previous: unknown, current: unknown) => number | null;
  buildDriverLapHistory: (
    driver: Record<string, unknown>,
    stints: unknown[],
    redFlagPeriods: number,
  ) => {
    starting_fuel: number | null;
    lap_history: { lap: number; fuel_kg: number | null }[];
  };
};

describe("practice lap fuel telemetry", () => {
  it("preserves precise measured fuel and keeps missing readings null", () => {
    const result = fuelHelpers.buildDriverLapHistory(
      {
        "session-history": { "lap-history-data": [{}, {}, {}, {}, {}, {}] },
        "per-lap-info": [
          { "lap-number": 0, "car-status-data": { "fuel-in-tank": 20 } },
          {
            "lap-number": 1,
            "car-status-data": { "fuel-in-tank": 5.68295431137085 },
          },
          {
            "lap-number": 2,
            "car-status-data": { "fuel-in-tank": 5.686991 },
          },
          {
            "lap-number": 3,
            "car-status-data": { "fuel-in-tank": 8.458165 },
          },
          {
            "lap-number": 4,
            "car-status-data": { "fuel-in-tank": 7.280992 },
          },
          { "lap-number": 5, "car-status-data": {} },
          { "lap-number": 6, "car-status-data": { "fuel-in-tank": 0 } },
        ],
      },
      [],
      0,
    );

    const history = JSON.parse(JSON.stringify(result));
    expect(history.starting_fuel).toBe(20);
    expect(history.lap_history.map((lap: { fuel_kg: number | null }) => lap.fuel_kg)).toEqual([
      5.683,
      5.687,
      8.458,
      7.281,
      null,
      0,
    ]);
    expect(
      history.lap_history.map((lap: { fuel_kg: number | null }, index: number) =>
        fuelHelpers.fuelConsumedBetween(
          index > 0 ? history.lap_history[index - 1].fuel_kg : null,
          lap.fuel_kg,
        ),
      ),
    ).toEqual([null, null, null, 1.177, null, null]);
  });

  it("does not turn a refuel, unchanged, or missing reading into zero consumption", () => {
    expect(fuelHelpers.fuelConsumedBetween(null, 5.683)).toBeNull();
    expect(fuelHelpers.fuelConsumedBetween(5.683, 5.687)).toBeNull();
    expect(fuelHelpers.fuelConsumedBetween(5.687, 8.458)).toBeNull();
    expect(fuelHelpers.fuelConsumedBetween(8.458, 8.458)).toBeNull();
    expect(fuelHelpers.fuelConsumedBetween(8.458, 7.281)).toBe(1.177);
    expect(fuelHelpers.normalizeFuelKg(-1)).toBeNull();
    expect(fuelHelpers.normalizeFuelKg(" ")).toBeNull();
    expect(fuelHelpers.normalizeFuelKg(true)).toBeNull();
  });
});
