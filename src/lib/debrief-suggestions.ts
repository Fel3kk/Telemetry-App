export type DebriefSuggestionFacts = {
  stints: {
    stint: number;
    wear_change_pct: number | null;
    clean_pace_change_s: number | null;
  }[];
  race_comparison: {
    position: number | null;
    position_gained: number | null;
    nearby_drivers: {
      name: string | null | undefined;
      rival_time_minus_driver_s: number | null;
    }[];
  } | null;
  quali: {
    sector_gap_to_car_ahead_s: (number | null)[] | null;
    sector_gap_to_pole_s: (number | null)[] | null;
  } | null;
  pit_laps: number[];
  driver_lap_comparisons: {
    position: number | null;
    pit_laps: number[];
  }[];
};

export const STANDARD_SUGGESTIONS = [
  "📊 Stint tyre wear breakdown",
  "🏎️ Straight-line vs cornering pace",
  "🎯 Setup recommendation",
];

export function getDebriefSuggestions(facts: DebriefSuggestionFacts | null): string[] {
  if (!facts) return STANDARD_SUGGESTIONS;

  const suggestions: string[] = [];
  const secondStint = facts.stints.find((stint) => stint.stint === 2);
  if ((secondStint?.wear_change_pct ?? 0) > 15 || (secondStint?.clean_pace_change_s ?? 0) > 0.4) {
    suggestions.push("📉 Why did my Stint 2 pace fall off?");
  }

  const race = facts.race_comparison;
  if ((race?.position_gained ?? 0) < 0) {
    suggestions.push("🚦 How did we lose positions after the start?");
  }

  const closeRival = race?.nearby_drivers.find(
    (rival) =>
      typeof rival.name === "string" &&
      rival.rival_time_minus_driver_s !== null &&
      Math.abs(rival.rival_time_minus_driver_s) < 2,
  );
  if (closeRival) {
    suggestions.push(`⚔️ Compare my clean pace against ${closeRival.name}`);
  }

  const sectorGaps = facts.quali?.sector_gap_to_car_ahead_s ?? facts.quali?.sector_gap_to_pole_s;
  const sector2Gap = sectorGaps?.[1];
  const otherSectorGaps = [sectorGaps?.[0], sectorGaps?.[2]].filter(
    (gap): gap is number => typeof gap === "number",
  );
  if (
    typeof sector2Gap === "number" &&
    otherSectorGaps.length > 0 &&
    Math.abs(sector2Gap) > Math.max(...otherSectorGaps.map(Math.abs))
  ) {
    suggestions.push("⏱️ Where am I losing time in Sector 2?");
  }

  const playerPitLap = facts.pit_laps[0];
  const nearbyPitRival = facts.driver_lap_comparisons.find(
    (rival) =>
      rival.position !== null &&
      race &&
      race.position !== null &&
      Math.abs(rival.position - race.position) <= 1 &&
      rival.pit_laps.length > 0 &&
      playerPitLap !== undefined &&
      Math.abs(rival.pit_laps[0] - playerPitLap) >= 2,
  );
  if (nearbyPitRival) {
    suggestions.push("🛑 Did our pit stop timing cost us track position?");
  }

  return [...suggestions, ...STANDARD_SUGGESTIONS];
}
