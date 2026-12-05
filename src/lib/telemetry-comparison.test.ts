import { describe, expect, it } from "vitest";
import { compareLaps, comparisonDrivers, metricValue, type ComparisonDriver } from "./telemetry-comparison";

describe("retained player and AI telemetry comparisons", () => {
  const you: ComparisonDriver = { name: "Piotr Feledziak", lap_history: [{ lap: 1, lap_time: "1:30.000", fuel_kg: 32 }, { lap: 3, lap_time: "1:31.000", tyre_wear: { FL: 60 }, ers_deployed_j: 3500000 }] };
  const rival: ComparisonDriver = { name: "Alonso", lap_history: [{ lap: 1, lap_time: "1:31.000", fuel_kg: 33 }, { lap: 2, lap_time: "1:30.000" }, { lap: 3, lap_time: "1:29.000", tyre_wear: { FL: 80 }, ers_deployed_j: 4000000 }] };
  it("pairs recorded lap numbers rather than shifting missing laps", () => {
    expect(compareLaps(you, rival, "lap_time", false).map((r) => [r.lap, r.delta])).toEqual([[1, -1], [2, null], [3, 2]]);
  });
  it("uses retained opponent fuel and tyre wear", () => {
    expect(compareLaps(you, rival, "fuel_kg", false)[0]?.delta).toBe(-1);
    expect(compareLaps(you, rival, "tyre_wear.FL", false)[2]?.delta).toBe(-20);
  });
  it("converts stored ERS joules to megajoules", () => {
    expect(compareLaps(you, rival, "ers_deployed_j", false)[2]?.delta).toBe(-0.5);
  });
  it("keeps absent telemetry distinct from a recorded zero or false fault", () => {
    expect(metricValue({ lap: 1 }, "fuel_kg")).toBeNull();
    expect(metricValue({ lap: 1, fuel_kg: 0 }, "fuel_kg")).toBe(0);
    expect(metricValue({ lap: 1, damage: { ers_fault: false } }, "damage.ers_fault")).toBe(0);
  });
  it("excludes both comparison values when either driver pits or sees a safety car", () => {
    const p = { ...you, lap_history: [{ lap: 1, lap_time: "1:30.000", pit_status: 1 }] };
    expect(compareLaps(p, rival, "lap_time", true)[0]?.delta).toBeNull();
    expect(compareLaps(p, rival, "lap_time", false)[0]?.delta).toBe(-1);
    expect(compareLaps({ ...p, lap_history: [{ lap: 1, lap_time: "1:30.000", sc_status: 2 }] }, rival, "lap_time", true)[0]?.excluded).toBe(true);
  });
  it("prefers complete opponent telemetry over race-story timing fallbacks", () => {
    const drivers = comparisonDrivers({ id: "s", driver_name: you.name, track_name: "Zandvoort", category: "Race", lap_history: you.lap_history, other_driver_lap_histories: [rival], race_story: { driver_lap_times: [{ name: rival.name, laps: [{ ms: 120000 }] }] } });
    expect(drivers[1]?.lap_history[0]?.fuel_kg).toBe(33);
    expect(rival.lap_history).toHaveLength(3);
  });
});