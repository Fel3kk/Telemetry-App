import { afterEach, describe, expect, it, vi } from "vitest";
import { answerSeasonQuestion } from "./season-ai.server";
import { callGemini, verifyUser } from "./ai-debrief.server";

vi.mock("./ai-debrief.server", () => ({
  callGemini: vi.fn(),
  verifyUser: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("answerSeasonQuestion", () => {
  it("loads and summarizes uploaded sessions from every season in the active career", async () => {
    vi.mocked(verifyUser).mockResolvedValue("user-1");
    vi.mocked(callGemini).mockResolvedValue({
      ok: true,
      json: { answer: "Your results across both seasons are available." },
      model: "test-model",
    });

    const sessions = [2025, 2026].map((season) => ({
      id: `session-${season}`,
      season,
      track_name: `Track ${season}`,
      category: "Race",
      session_type: null,
      driver_name: "PLAYER",
      starting_position: 2,
      finishing_position: 1,
      session_date: `${season}-01-01`,
      race_story: null,
      results: [{ name: "PLAYER", team: "McLaren", position: 1, points: 25 }],
    }));
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      return Response.json(
        url.searchParams.get("select")?.startsWith("id,lap_history") ? [] : sessions,
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await answerSeasonQuestion({
      authorization: "Bearer user-token",
      career: "driver-1",
      question: "Compare my stats across seasons",
      history: [],
    });

    expect(result).toMatchObject({
      ok: true,
      answer: "Your results across both seasons are available.",
    });
    const requests = fetchMock.mock.calls.map(([url]) => new URL(String(url)));
    expect(requests.length).toBe(2);
    expect(requests[1]?.searchParams.get("select")).toBe(
      "id,lap_history,other_driver_lap_histories",
    );
    expect(requests.every((url) => !url.searchParams.has("season"))).toBe(true);
    expect(requests.every((url) => url.searchParams.get("user_id") === "eq.user-1")).toBe(true);
    expect(requests.every((url) => url.searchParams.get("career_slot") === "eq.driver-1")).toBe(
      true,
    );
    const prompt = vi.mocked(callGemini).mock.calls[0]?.[0] ?? "";
    expect(prompt).toContain('"season_count":2');
    expect(prompt).toContain('"season":2025');
    expect(prompt).toContain('"season":2026');
  });
});
