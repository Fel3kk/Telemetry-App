import { describe, expect, it } from "vitest";
import { tyreStrategyTimeline } from "./tyre-strategy-timeline";

describe("tyre strategy timeline", () => {
  it("builds compound stints and pit markers from recorded lap numbers", () => {
    const result = tyreStrategyTimeline({
      id: "race",
      driver_name: "Player",
      category: "Race",
      track_name: "Zandvoort",
      lap_history: [
        { lap: 1, current_tyre_compound: "Soft" },
        { lap: 2, current_tyre_compound: "Soft", sc_status: 1 },
        { lap: 3, current_tyre_compound: "Soft", pit_status: 1 },
        { lap: 4, current_tyre_compound: "Medium", sc_status: "VSC" },
        { lap: 6, current_tyre_compound: "Medium", sc_status: 3 },
      ],
      other_driver_lap_histories: [
        {
          name: "Rival",
          lap_history: [
            { lap: 2, current_tyre_compound: "Soft", sc_status: "Safety Car" },
            { lap: 4, current_tyre_compound: "Medium", sc_status: 2 },
          ],
        },
      ],
      race_story: {
        classification: [{ name: "Player", position: 2 }],
        starting_grid: [{ name: "Player", position: 4 }],
      },
    });

    expect(result.totalLaps).toBe(6);
    expect(result.raceControlLaps).toEqual([
      { lap: 2, statuses: ["SC"] },
      { lap: 4, statuses: ["VSC"] },
      { lap: 6, statuses: ["Red flag"] },
    ]);
    expect(result.drivers[0]).toMatchObject({
      name: "Player",
      position: 2,
      gridPosition: 4,
      lapsCompleted: 5,
      pitLaps: [3],
      stints: [
        { startLap: 1, endLap: 3, compound: "Soft" },
        { startLap: 4, endLap: 4, compound: "Medium" },
        { startLap: 6, endLap: 6, compound: "Medium" },
      ],
    });
  });
});
