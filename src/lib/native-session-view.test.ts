import { describe, expect, it } from "vitest";
import type { Session } from "./f1-shell";
import { qualifyingSessions, racePositionHistory, selectTelemetrySession, sessionLaps, sessionResults } from "./native-session-view";

const row = (id: string, category: string, extra: Partial<Session> = {}): Session => ({ id, category, season: 2, track_name: "Shanghai", created_at: "2026-12-06", starting_position: null, finishing_position: null, ...extra });

describe("native weekend session selection", () => {
  it("opens sprint measurements instead of an unrelated qualifying or result-only entry", () => {
    const sessions = [row("q", "Qualifying"), row("summary", "Sprint"), row("telemetry", "sprint", { lap_history: [{ lap: 1, lap_time: "1:32.000" }] })];
    expect(selectTelemetrySession(sessions, "Sprint")?.id).toBe("telemetry");
    expect(selectTelemetrySession(sessions, "Sprint", "summary")?.id).toBe("summary");
  });
  it("never substitutes the main race when a requested sprint is absent", () => {
    expect(selectTelemetrySession([row("race", "Race")], "Sprint")).toBeUndefined();
  });
  it("shows all qualifying segments in order and keeps shootout separate", () => {
    const sessions = [row("q3", "Qualifying", { session_type: "Qualifying 3" }), row("s1", "Sprint Shootout"), row("q1", "Qualifying", { session_type: "Qualifying 1" })];
    expect(qualifyingSessions(sessions, "Race").map((session) => session.id)).toEqual(["q1", "q3"]);
    expect(qualifyingSessions(sessions, "Sprint").map((session) => session.id)).toEqual(["s1"]);
  });
  it("reads preserved position and lap data when a session has no prebuilt race timeline", () => {
    const session = row("race", "Race", { lap_history: [{ lap: 5, position: 7, lap_time: "1:30.000" }] });
    expect(racePositionHistory(session)).toEqual([{ lap: 5, position: 7 }]);
    expect(sessionLaps(row("old", "Race", { lap_history: [], race_story: { player_lap_history: session.lap_history } }))).toEqual(session.lap_history);
  });
  it("renders classification-only saved results without requiring a position timeline", () => {
    expect(sessionResults(row("summary", "Race", { race_story: { classification: [{ name: "FELEDZIAK", position: 7 }] } }))[0]?.name).toBe("FELEDZIAK");
  });
});