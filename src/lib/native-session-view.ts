import { type Session } from "./f1-shell";
import { adaptNativeLaps } from "./native-lap-telemetry";

export function categoryKey(value: unknown) {
  const key = String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/shootout|sprintqual/.test(key)) return "shootout";
  if (/quali/.test(key)) return "qualifying";
  if (/sprint/.test(key)) return "sprint";
  if (/practi|^fp[123]$/.test(key)) return "practice";
  return key;
}

export function sessionLaps(session: Session | undefined) {
  if (!session) return [];
  const story = session.race_story ?? {};
  const candidates = [session.lap_history, story.lap_history, story.player_lap_history];
  return candidates.find((laps) => Array.isArray(laps) && laps.length) ?? [];
}

export function selectTelemetrySession(sessions: Session[], cat?: string, selectedId?: string) {
  const selected = sessions.find((session) => session.id === selectedId);
  if (selected) return selected;
  const exact = cat ? sessions.filter((session) => categoryKey(session.category) === categoryKey(cat)) : [];
  const candidates = cat ? exact : sessions.filter((session) => ["race", "sprint"].includes(categoryKey(session.category)));
  const available = candidates.length || cat ? candidates : sessions;
  return available.find((session) => sessionLaps(session).length > 0) ?? available[0];
}

export function qualifyingSessions(sessions: Session[], cat?: string) {
  const target = ["sprint", "shootout"].includes(categoryKey(cat)) ? "shootout" : "qualifying";
  const rank = (session: Session) => Number(session.session_type?.match(/[123]/)?.[0] ?? 0);
  return sessions.filter((session) => categoryKey(session.category) === target).sort((a, b) => rank(a) - rank(b));
}

export function sessionResults(session: Session) {
  const rows = Array.isArray(session.results) && session.results.length ? session.results : session.race_story?.classification;
  return (Array.isArray(rows) ? rows : []).map((row: any) => ({
    ...row,
    name: row.name ?? row.driver_name ?? row["driver-name"] ?? "Unknown",
    position: row.position ?? row["track-position"],
    best_lap: row.best_lap ?? row.best_lap_time ?? row["best-lap-time-str"] ?? row.q3 ?? row.q2 ?? row.q1,
  })).sort((a: any, b: any) => (Number(a.position) || 99) - (Number(b.position) || 99));
}

export function racePositionHistory(session: Session) {
  const stored = session.race_story?.position_history;
  if (Array.isArray(stored) && stored.length) return stored.map((point: any) => ({
    lap: Number(point.lap ?? point["lap-number"]),
    position: Number(point.position ?? point["track-position"]),
  })).filter((point) => Number.isFinite(point.lap) && point.position > 0).sort((a, b) => a.lap - b.lap);
  return adaptNativeLaps(sessionLaps(session)).flatMap((lap) => lap.position == null ? [] : [{ lap: lap.lap, position: lap.position }]);
}

export function formatTelemetryTime(seconds: number | null) {
  if (seconds == null || seconds <= 0) return "—";
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
}

export function lapSeconds(value: unknown): number | null {
  const match = String(value ?? "").match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const seconds = Number(match[1] ?? 0) * 60 + Number(match[2]);
  return seconds > 0 ? seconds : null;
}