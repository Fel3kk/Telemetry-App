import { describe, expect, it } from "vitest";
import { totalLaps, trackStrategyPresets } from "./strategies";

describe("trackStrategyPresets", () => {
  it("creates 1-stop and 2-stop templates that match the known race distance", () => {
    const presets = trackStrategyPresets("monza");

    expect(presets).toHaveLength(2);
    expect(presets.map((preset) => totalLaps(preset.stints))).toEqual([27, 27]);
    expect(presets.map((preset) => preset.stints.length)).toEqual([2, 3]);
    expect(presets[0]?.stints.map((stint) => stint.compound)).toEqual(["Medium", "Hard"]);
    expect(presets[1]?.stints.map((stint) => stint.compound)).toEqual(["Soft", "Medium", "Hard"]);
  });

  it("does not offer a preset without a known circuit lap count", () => {
    expect(trackStrategyPresets("unknown_track")).toEqual([]);
  });
});
