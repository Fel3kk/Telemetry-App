import { describe, expect, it } from "vitest";
import {
  getDebriefSuggestions,
  STANDARD_SUGGESTIONS,
  type DebriefSuggestionFacts,
} from "./debrief-suggestions";

const emptyFacts = (): DebriefSuggestionFacts => ({
  stints: [],
  race_comparison: {
    position: null,
    position_gained: null,
    nearby_drivers: [],
  },
  quali: null,
  pit_laps: [],
  driver_lap_comparisons: [],
});

describe("AI debrief suggestions", () => {
  it("adds fact-backed suggestions for tyre drop, lost places, a close rival, sector two and pit timing", () => {
    const facts = emptyFacts();
    facts.stints = [{ stint: 2, wear_change_pct: 16, clean_pace_change_s: 0.2 }];
    facts.race_comparison = {
      position: 6,
      position_gained: -2,
      nearby_drivers: [{ name: "Rival", rival_time_minus_driver_s: 1.5 }],
    };
    facts.quali = {
      sector_gap_to_car_ahead_s: [0.1, 0.35, 0.2],
      sector_gap_to_pole_s: null,
    };
    facts.pit_laps = [20];
    facts.driver_lap_comparisons = [{ position: 5, pit_laps: [17] }];

    expect(getDebriefSuggestions(facts)).toEqual([
      "📉 Why did my Stint 2 pace fall off?",
      "🚦 How did we lose positions after the start?",
      "⚔️ Compare my clean pace against Rival",
      "⏱️ Where am I losing time in Sector 2?",
      "🛑 Did our pit stop timing cost us track position?",
      ...STANDARD_SUGGESTIONS,
    ]);
  });

  it("keeps the standard prompts when measurements sit exactly on thresholds", () => {
    const facts = emptyFacts();
    facts.stints = [{ stint: 2, wear_change_pct: 15, clean_pace_change_s: 0.4 }];
    facts.race_comparison = {
      position: 6,
      position_gained: 0,
      nearby_drivers: [{ name: "Rival", rival_time_minus_driver_s: 2 }],
    };
    facts.quali = {
      sector_gap_to_car_ahead_s: [0.1, 0.1, 0.2],
      sector_gap_to_pole_s: null,
    };
    facts.pit_laps = [20];
    facts.driver_lap_comparisons = [{ position: 9, pit_laps: [17] }];

    expect(getDebriefSuggestions(facts)).toEqual(STANDARD_SUGGESTIONS);
    expect(getDebriefSuggestions(null)).toEqual(STANDARD_SUGGESTIONS);
  });
});
