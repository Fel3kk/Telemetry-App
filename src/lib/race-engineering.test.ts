import { describe, expect, it } from "vitest";
import {
  FUEL_SECONDS_PER_KG,
  fuelCorrectedPace,
  isEngineeringSession,
  theoreticalBestLap,
  tyreDegradation,
  type EngineeringSession,
} from "./race-engineering";

describe("race engineering telemetry", () => {
  it("selects only practice and qualifying session types", () => {
    expect(isEngineeringSession({ category: "Practice", session_type: "Practice 1" })).toBe(true);
    expect(isEngineeringSession({ category: "Sprint", session_type: "Sprint Qualifying" })).toBe(
      true,
    );
    expect(isEngineeringSession({ category: "Race", session_type: "Race" })).toBe(false);
  });

  it("combines best sectors across runs and reports the gap to the actual best lap", () => {
    const sessions: EngineeringSession[] = [
      {
        id: "fp1",
        category: "Practice",
        session_type: "Practice 1",
        lap_history: [
          { lap: 1, lap_time: "1:30.600", s1: "30.100", s2: "30.100", s3: "30.400" },
          {
            lap: 2,
            lap_time: "1:20.000",
            s1: "25.000",
            s2: "25.000",
            s3: "30.000",
            is_valid: false,
          },
        ],
      },
      {
        id: "q",
        category: "Qualifying",
        session_type: "Q3",
        lap_history: [{ lap: 3, lap_time: "1:30.400", s1: "30.000", s2: "30.200", s3: "30.200" }],
      },
    ];

    const result = theoreticalBestLap(sessions);
    expect(result.actualBest?.time).toBeCloseTo(90.4);
    expect(result.potentialTime).toBeCloseTo(90.3);
    expect(result.timeLeft).toBeCloseTo(0.1);
    expect(result.bestBySector.s1?.session).toBe("Q3");
  });

  it("summarizes observed tyre wear and lap-time trends without forecasting tyre life", () => {
    const result = tyreDegradation([
      {
        id: "fp1",
        category: "Practice",
        session_type: "Practice 1",
        lap_history: [
          { lap: 1, lap_time: "1:30.000", current_tyre_compound: "Soft", tyre_wear: { FL: 60 } },
          { lap: 2, lap_time: "1:30.100", current_tyre_compound: "Soft", tyre_wear: { FL: 65 } },
          { lap: 3, lap_time: "1:30.200", current_tyre_compound: "Soft", tyre_wear: { FL: 70 } },
          { lap: 4, lap_time: "1:30.300", current_tyre_compound: "Soft", tyre_wear: { FL: 75 } },
        ],
      },
    ]);

    const soft = result.compounds.find((compound) => compound.compound === "Soft");
    expect(soft?.lapTimeTrendSecondsPerLap).toBeCloseTo(0.1);
    expect(soft?.latest).toEqual({ session: "Practice 1", lap: 4, wear: 75 });
    expect(soft).not.toHaveProperty("lapsToThreshold");

    const pitSplit = tyreDegradation([
      {
        id: "fp2",
        category: "Practice",
        session_type: "Practice 2",
        lap_history: [
          { lap: 1, lap_time: "1:30.000", current_tyre_compound: "Soft", tyre_wear: { FL: 10 } },
          { lap: 2, lap_time: "1:30.100", current_tyre_compound: "Soft", tyre_wear: { FL: 15 } },
          { lap: 3, lap_time: "1:30.200", current_tyre_compound: "Soft", tyre_wear: { FL: 20 } },
          { lap: 4, lap_time: "1:30.300", current_tyre_compound: "Soft", tyre_wear: { FL: 25 } },
          {
            lap: 5,
            lap_time: "1:35.000",
            current_tyre_compound: "Soft",
            tyre_wear: { FL: 30 },
            pit_status: 1,
          },
          { lap: 6, lap_time: "1:30.000", current_tyre_compound: "Soft", tyre_wear: { FL: 10 } },
          { lap: 7, lap_time: "1:30.100", current_tyre_compound: "Soft", tyre_wear: { FL: 15 } },
          { lap: 8, lap_time: "1:30.200", current_tyre_compound: "Soft", tyre_wear: { FL: 20 } },
          { lap: 9, lap_time: "1:30.300", current_tyre_compound: "Soft", tyre_wear: { FL: 25 } },
        ],
      },
    ]);
    expect(
      pitSplit.compounds.find((compound) => compound.compound === "Soft")
        ?.lapTimeTrendSecondsPerLap,
    ).toBeCloseTo(0.1);

    const threshold = tyreDegradation([
      {
        id: "fp1",
        category: "Practice",
        session_type: "Practice 1",
        lap_history: [
          { lap: 1, lap_time: "1:30.000", current_tyre_compound: "Soft", tyre_wear: { FL: 70 } },
          { lap: 2, lap_time: "1:30.100", current_tyre_compound: "Soft", tyre_wear: { FL: 75 } },
          { lap: 3, lap_time: "1:30.200", current_tyre_compound: "Soft", tyre_wear: { FL: 80 } },
        ],
      },
    ]);
    const thresholdSoft = threshold.compounds.find((compound) => compound.compound === "Soft");
    expect(thresholdSoft?.latest?.wear).toBe(80);
    expect(thresholdSoft).not.toHaveProperty("lapsToThreshold");
  });

  it("normalizes lap pace to each session's median fuel load", () => {
    const rows = fuelCorrectedPace([
      {
        id: "practice",
        category: "Practice",
        session_type: "Practice 1",
        lap_history: [
          { lap: 5, lap_time: "1:31.000", fuel_kg: 30 },
          { lap: 6, lap_time: "1:30.700", fuel_kg: 20 },
          { lap: 7, lap_time: "1:30.400", fuel_kg: 10 },
          { lap: 8, lap_time: "1:30.300", fuel_kg: null },
        ],
      },
    ]);

    expect(FUEL_SECONDS_PER_KG).toBe(0.03);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.correctedTime)).toEqual([90.7, 90.7, 90.7]);
  });
});
