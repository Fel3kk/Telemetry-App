import { describe, expect, it } from "vitest";
import { aggregateSeasonAiContext, type SeasonAiSession } from "./season-ai";

const race: SeasonAiSession = {
  season: 2026,
  track_name: "Monza",
  category: "Race",
  driver_name: "PLAYER",
  starting_position: 5,
  race_story: {
    player_name: "PLAYER",
    classification: [
      { name: "PLAYER", team: "McLaren", position: 2, points: 18 },
      { name: "TEAMMATE", team: "McLaren", position: 1, points: 25 },
      { name: "RETIRED", team: "Ferrari", position: 18, status: "Retired" },
    ],
    starting_grid: [
      { name: "PLAYER", position: 5 },
      { name: "TEAMMATE", position: 2 },
    ],
  },
  lap_history: [
    { lap: 1, lap_time: "1:30.000" },
    { lap: 2, lap_time: "1:31.000" },
    { lap: 3, lap_time: "1:32.000" },
    { lap: 4, lap_time: "1:33.000" },
  ],
  other_driver_lap_histories: [
    {
      name: "TEAMMATE",
      team: "McLaren",
      lap_history: [
        { lap: 1, lap_time: "1:29.000" },
        { lap: 2, lap_time: "1:30.000" },
        { lap: 3, lap_time: "1:31.000" },
        { lap: 4, lap_time: "1:31.000" },
      ],
    },
  ],
};

describe("aggregateSeasonAiContext", () => {
  it("summarizes results, team achievements, grid gains, and recent teammate pace", () => {
    const qualifying: SeasonAiSession = {
      ...race,
      category: "Qualifying",
      race_story: { player_name: "PLAYER" },
      results: [
        { name: "PLAYER", team: "McLaren", position: 3, best_lap: "1:30.000" },
        { name: "TEAMMATE", team: "McLaren", position: 2, best_lap: "1:29.500" },
      ],
    };

    const summary = aggregateSeasonAiContext([qualifying, race]).seasons[0]!;

    expect(summary.player_points_progression).toEqual([
      {
        track: "Monza",
        category: "Race",
        position: 2,
        grid: 5,
        points: 18,
        cumulative_points: 18,
      },
    ]);
    expect(summary.double_podiums).toEqual([
      {
        track: "Monza",
        date: "",
        category: "Race",
        team: "McLaren",
        drivers: ["PLAYER", "TEAMMATE"],
      },
    ]);
    expect(summary.driver_dnf_records).toContainEqual({
      driver: "RETIRED",
      count: 1,
      tracks: ["Monza"],
    });
    expect(summary.biggest_grid_gains[0]).toMatchObject({
      driver: "PLAYER",
      grid: 5,
      finish: 2,
      gained: 3,
    });
    expect(summary.teammate_qualifying_deltas[0]).toMatchObject({
      player: "PLAYER",
      teammate: "TEAMMATE",
      delta_seconds: 0.5,
    });
    expect(summary.teammate_race_pace_last_four[0]).toMatchObject({
      teammate: "TEAMMATE",
      comparable_laps: 3,
      player_minus_teammate_median_seconds: 1,
    });
    expect(summary.constructor_points).toEqual([{ team: "McLaren", points: 43 }]);
  });

  it("does not invent teammate pace when same-lap telemetry is missing", () => {
    const summary = aggregateSeasonAiContext([
      {
        ...race,
        lap_history: [],
        other_driver_lap_histories: [],
      },
    ]).seasons[0]!;

    expect(summary.teammate_race_pace_last_four).toEqual([]);
  });

  it("keeps season totals and progression separate across seasons", () => {
    const summary = aggregateSeasonAiContext([
      race,
      { ...race, season: 2027, track_name: "Monaco" },
    ]);

    expect(summary.season_count).toBe(2);
    expect(
      summary.seasons.map(({ season, session_count, player_points_progression }) => ({
        season,
        session_count,
        final_points: player_points_progression.at(-1)?.cumulative_points,
      })),
    ).toEqual([
      { season: 2026, session_count: 1, final_points: 18 },
      { season: 2027, session_count: 1, final_points: 18 },
    ]);
  });
});
