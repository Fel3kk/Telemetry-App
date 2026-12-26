import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDashboardSessions, trackCountryCode, trackFlag, trackSlug } from "./f1-shell";

describe("dashboard session index", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests only scalar dashboard metadata, never lap or result payloads", async () => {
    let requested: URL | undefined;
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      requested = new URL(String(input));
      return Response.json([
        {
          id: "session-1",
          season: 3,
          career_slot: "driver-1",
          driver_name: "Driver",
          track_name: "Monza",
          category: "Race",
          session_type: "Race",
          starting_pos: 5,
          finishing_pos: 2,
          session_date: "2026-06-01T10:00:00Z",
        },
      ]);
    });

    const sessions = await fetchDashboardSessions();
    const columns = requested?.searchParams.get("select")?.split(",") ?? [];

    expect(columns).toEqual(
      expect.arrayContaining([
        "id",
        "season",
        "career_slot",
        "track_name",
        "category",
        "session_type",
        "starting_pos",
        "finishing_pos",
        "created_at",
      ]),
    );
    expect(columns).not.toEqual(
      expect.arrayContaining(["lap_history", "stints", "race_story", "results"]),
    );
    expect(sessions[0]).toMatchObject({
      id: "session-1",
      starting_position: 5,
      finishing_position: 2,
    });
  });

  it("normalizes Sepang aliases and resolves Malaysia's flag and country code", () => {
    expect(trackSlug("Sepang")).toBe("sepang");
    expect(trackSlug("Malaysia")).toBe("sepang");
    expect(trackSlug("Malaysia (Sepang)")).toBe("sepang");
    expect(trackSlug("Sepang International Circuit")).toBe("sepang");
    expect(trackFlag("Malaysia (Sepang)")).toBe("🇲🇾");
    expect(trackCountryCode("Malaysia (Sepang)")).toBe("MAS");
  });
});
