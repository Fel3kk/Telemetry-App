import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { debriefSessionLabel, fetchDebriefSessions } from "./debrief-sessions";
import { buildDebriefFacts } from "./race-debrief";

describe("saved debrief sessions", () => {
  it("queries stored position columns and preserves the player's P7 to P10 result", async () => {
    const requests: URL[] = [];
    const client = createClient("https://sessions.example", "public-test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          const requested = new URL(String(input));
          requests.push(requested);
          const columns = requested.searchParams.get("select")?.split(",") ?? [];
          if (requested.searchParams.get("select") === "id,track_name") {
            return Response.json([{ id: "race-1", track_name: "Abu Dhabi" }]);
          }
          const correct =
            columns.includes("starting_position:starting_pos") &&
            columns.includes("finishing_position:finishing_pos") &&
            columns.includes("other_driver_lap_histories");
          return Response.json(
            correct
              ? [
                  {
                    id: "race-1",
                    track_name: "Abu Dhabi",
                    category: "Race",
                    starting_position: 7,
                    finishing_position: 10,
                    other_driver_lap_histories: [
                      { name: "RIVAL", lap_history: [{ lap: 1, lap_time: "1:30.000" }] },
                    ],
                  },
                ]
              : { message: "Unknown session columns" },
            { status: correct ? 200 : 400 },
          );
        },
      },
    });
    const rows = await fetchDebriefSessions(client, {
      season: 2,
      career: "driver-1",
      track: "abu_dhabi",
      cat: "Race",
    });
    expect(requests[0]?.searchParams.get("select")).toBe("id,track_name");
    expect(requests[0]?.searchParams.get("season")).toBe("eq.2");
    expect(requests[0]?.searchParams.get("career_slot")).toBe("eq.driver-1");
    expect(requests[1]?.searchParams.get("track_name")).toContain("Abu Dhabi");
    expect(rows).toHaveLength(1);
    expect(rows[0].starting_position).toBe(7);
    expect(rows[0].finishing_position).toBe(10);
    expect(rows[0].other_driver_lap_histories?.[0].name).toBe("RIVAL");
    expect(buildDebriefFacts(rows[0])).toMatchObject({ grid: 7, finish: 10 });
  });

  it("does not disguise a failed request as an empty weekend", async () => {
    const client = createClient("https://sessions.example", "public-test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async () =>
          Response.json({ code: "42501", message: "Permission denied" }, { status: 403 }),
      },
    });
    await expect(
      fetchDebriefSessions(client, { season: 1, career: null, track: "spa", cat: "Race" }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("includes Sprint alongside Race and labels Sprint rows by their category", async () => {
    const client = createClient("https://sessions.example", "public-test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async () =>
          Response.json([
            {
              id: "race-1",
              track_name: "Spa",
              category: "Race",
              session_type: "Race",
            },
            {
              id: "sprint-1",
              track_name: "Spa",
              category: "Sprint",
              session_type: "Race",
            },
          ]),
      },
    });

    const rows = await fetchDebriefSessions(client, {
      season: 1,
      career: null,
      track: "spa",
      cat: "Race",
    });

    expect(rows.map((row) => row.id)).toEqual(["race-1", "sprint-1"]);
    expect(debriefSessionLabel(rows[1])).toBe("Sprint · Race");
  });
});
