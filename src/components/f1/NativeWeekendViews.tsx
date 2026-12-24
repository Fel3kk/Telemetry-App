import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChartConfiguration } from "chart.js";
import { ChartCanvas } from "@/components/f1/ChartCanvas";
import { getActiveCareer } from "@/lib/career";
import {
  seasonAnalysisQuery,
  telemetryDetailQuery,
  telemetryQueryErrorMessage,
  weekendAnalysisQuery,
  weekendSessionsQuery,
} from "@/lib/telemetry-queries";
import { collapseOvertakeEvents, type LapOvertakeEvent } from "@/lib/telemetry-overtakes";
import { supabase } from "@/lib/supabase";

type Row = Record<string, unknown>;
type Standing = {
  name: string;
  team: string;
  points: number;
  wins: number;
  podiums: number;
  positions: Array<number | "DNF" | null>;
};
type ProgressSeries = {
  labels: string[];
  drivers: {
    points: Record<string, number[]>;
    positions: Record<string, number[]>;
    teams: Record<string, string>;
  };
  teams: {
    points: Record<string, number[]>;
    positions: Record<string, number[]>;
  };
  playerName: string;
  playerTeam: string;
};

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter(isRow) : [];
}

function text(value: unknown, fallback = "—") {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function teamColor(team: string) {
  const name = team.toLowerCase().replace(/[^a-z]/g, "");
  if (name.includes("ferrari")) return "#f91536";
  if (name.includes("redbull")) return "#3671c6";
  if (name.includes("mercedes")) return "#27f4d2";
  if (name.includes("mclaren")) return "#f58020";
  if (name.includes("astonmartin")) return "#229971";
  if (name.includes("alpine")) return "#0093cc";
  if (name.includes("williams")) return "#64c4ff";
  if (name.includes("racingbulls") || name === "rb") return "#6692ff";
  if (name.includes("haas")) return "#b6babd";
  if (name.includes("audi") || name.includes("sauber")) return "#f04646";
  if (name.includes("cadillac")) return "#7c7c7c";
  return "#4ea0ff";
}

function sessionId(session: Row) {
  const id = session.id ?? session.created_at;
  return id === null || id === undefined ? "" : String(id);
}

function formatTime(value: unknown) {
  if (typeof value === "string" && value.includes(":")) return value;
  const seconds = number(value);
  if (seconds === null) return "—";
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${(seconds - minutes * 60).toFixed(3).padStart(6, "0")}`;
}

function timeSeconds(value: unknown): number | null {
  if (typeof value !== "string") return number(value);
  const match = value.trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  return Number(match[1] ?? 0) * 60 + Number(match[2]);
}

function stintDetails(stint: Row, index: number) {
  const tyreSet = isRow(stint["tyre-set-data"]) ? stint["tyre-set-data"] : {};
  const compound = text(
    tyreSet["visual-tyre-compound"] ?? stint.compound ?? stint.current_tyre_compound,
    "Unknown tyre",
  );
  const startLap = number(stint["start-lap"] ?? stint.start_lap ?? stint.startLap);
  const endLap = number(stint["end-lap"] ?? stint.end_lap ?? stint.endLap);
  const laps =
    startLap !== null && endLap !== null
      ? Math.max(1, endLap - startLap + 1)
      : (number(stint["stint-length"]) ?? 1);
  const key = compound.toLowerCase();
  const color = key.includes("soft")
    ? "#ff4545"
    : key.includes("medium")
      ? "#ffc847"
      : key.includes("hard")
        ? "#f4f4f5"
        : key.includes("inter")
          ? "#3ddc84"
          : key.includes("wet")
            ? "#4ea0ff"
            : "#858794";
  return {
    index,
    compound,
    startLap,
    endLap,
    laps,
    color,
    textColor: key.includes("medium") || key.includes("hard") ? "#111114" : "#ffffff",
  };
}

function matchesCategory(session: Row, category: string, defaultPattern: RegExp) {
  const label = `${text(session.category, "")} ${text(session.session_type, "")}`;
  if (/practice/i.test(defaultPattern.source)) {
    return (
      (/practice|sprint|race/i.test(label) || /\b(?:fp|p)[123]\b/i.test(label)) &&
      !/qualifying|shootout/i.test(label)
    );
  }
  if (/quali|shootout/i.test(defaultPattern.source)) {
    if (/^sprint$/i.test(category)) return /sprint.*(quali|shootout)/i.test(label);
    if (/^race$/i.test(category)) return /qualifying/i.test(label) && !/sprint/i.test(label);
    return defaultPattern.test(label);
  }
  if (/^sprint$/i.test(category)) return /sprint/i.test(label);
  if (/^race$/i.test(category)) return /race/i.test(label) && !/sprint/i.test(label);
  return category
    ? label.toLowerCase().includes(category.toLowerCase())
    : defaultPattern.test(label);
}

function qualifyingSegmentRank(session: Row) {
  const label = `${text(session.category, "")} ${text(session.session_type, "")}`.toLowerCase();
  if (/q3|sq3|shootout 3/.test(label)) return 3;
  if (/q2|sq2|shootout 2/.test(label)) return 2;
  return 1;
}

function trackRaceLength(track: string) {
  const laps: Record<string, number> = {
    melbourne: 58,
    shanghai: 56,
    suzuka: 53,
    sakhir: 57,
    bahrain: 57,
    jeddah: 50,
    miami: 57,
    montreal: 70,
    monaco: 78,
    catalunya: 66,
    austria: 71,
    austria_reverse: 71,
    silverstone: 52,
    silverstone_reverse: 52,
    spa: 44,
    hungaroring: 70,
    zandvoort: 72,
    zandvoort_reverse: 72,
    monza: 53,
    madring: 57,
    madrid: 57,
    baku: 51,
    singapore: 61,
    texas: 56,
    austin: 56,
    mexico: 71,
    mexico_city: 71,
    interlagos: 71,
    brazil: 71,
    sao_paulo: 71,
    las_vegas: 50,
    vegas: 50,
    losail: 57,
    qatar: 57,
    abu_dhabi: 58,
    yas_marina: 58,
    imola: 63,
    portimao: 66,
  };
  const key = track
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return laps[key] ?? null;
}

function fuelConsumedBetween(previous: unknown, current: unknown) {
  const before = number(previous);
  const after = number(current);
  if (before === null || after === null || before <= after) return null;
  const consumed = Number((before - after).toFixed(3));
  return consumed > 0 ? consumed : null;
}

function scoringSessions(sessions: Row[]) {
  return sessions
    .filter((session) =>
      /^(race|sprint)$/i.test(text(session.category, text(session.session_type, ""))),
    )
    .sort((a, b) => {
      const dateA = text(a.session_date, text(a.created_at, ""));
      const dateB = text(b.session_date, text(b.created_at, ""));
      return dateA.localeCompare(dateB);
    });
}

function calculateStandings(sessions: Row[]): Standing[] {
  const standings = new Map<string, Standing>();
  const rounds = scoringSessions(sessions);
  rounds.forEach((session, roundIndex) => {
    const sprint = /^sprint$/i.test(text(session.category, text(session.session_type, "")));
    const story = isRow(session.race_story) ? session.race_story : {};
    const dnfNames = new Set(
      rows(story.classification)
        .filter(
          (result) =>
            result.is_dnf || (result.status && !/finished|active/i.test(String(result.status))),
        )
        .map((result) => text(result.name, "").trim().toLowerCase()),
    );
    for (const result of rows(session.results)) {
      const name = text(result.name, "").trim();
      if (!name) continue;
      const standing = standings.get(name) ?? {
        name,
        team: text(result.team, ""),
        points: 0,
        wins: 0,
        podiums: 0,
        positions: Array.from({ length: rounds.length }, () => null),
      };
      const position = number(result.position);
      const dnf = dnfNames.has(name.toLowerCase());
      const positionPoints = sprint
        ? ([0, 8, 7, 6, 5, 4, 3, 2, 1][position ?? -1] ?? 0)
        : ([0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1][position ?? -1] ?? 0);
      standing.points += dnf ? 0 : (number(result.points) ?? positionPoints);
      if (position === 1) standing.wins += 1;
      if (position !== null && position <= 3) standing.podiums += 1;
      standing.positions[roundIndex] = dnf ? "DNF" : position;
      if (!standing.team) standing.team = text(result.team, "");
      standings.set(name, standing);
    }
  });
  return [...standings.values()].sort(
    (a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name),
  );
}

function calculateProgress(sessions: Row[]): ProgressSeries {
  const rounds = scoringSessions(sessions);
  const labels = rounds.map((session, index) => {
    const code = text(session.track_code, text(session.track_name, "RACE"))
      .slice(0, 3)
      .toUpperCase();
    const sprint = /^sprint$/i.test(text(session.category, text(session.session_type, "")));
    return `R${index + 1} ${code}${sprint ? " (S)" : ""}`;
  });
  const driverPoints: Record<string, number[]> = {};
  const driverTeams: Record<string, string> = {};

  rounds.forEach((session, roundIndex) => {
    const story = isRow(session.race_story) ? session.race_story : {};
    const dnfNames = new Set(
      rows(story.classification)
        .filter(
          (result) =>
            result.is_dnf || (result.status && !/finished|active/i.test(String(result.status))),
        )
        .map((result) => text(result.name, "").trim().toLowerCase()),
    );
    const sprint = /^sprint$/i.test(text(session.category, text(session.session_type, "")));
    for (const result of rows(session.results)) {
      const name = text(result.name, "").trim();
      if (!name) continue;
      if (!driverPoints[name]) driverPoints[name] = Array.from({ length: roundIndex }, () => 0);
      driverTeams[name] = text(result.team, driverTeams[name] ?? "Unassigned");
      const previous = roundIndex > 0 ? (driverPoints[name][roundIndex - 1] ?? 0) : 0;
      const position = number(result.position);
      const pointsForPosition = sprint
        ? ([0, 8, 7, 6, 5, 4, 3, 2, 1][position ?? -1] ?? 0)
        : ([0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1][position ?? -1] ?? 0);
      const points = dnfNames.has(name.toLowerCase())
        ? 0
        : (number(result.points) ?? pointsForPosition);
      driverPoints[name][roundIndex] = previous + points;
    }
    Object.values(driverPoints).forEach((points) => {
      points[roundIndex] ??= roundIndex > 0 ? (points[roundIndex - 1] ?? 0) : 0;
    });
  });

  const teamPoints: Record<string, number[]> = {};
  Object.entries(driverPoints).forEach(([name, points]) => {
    const team = driverTeams[name] || "Unassigned";
    teamPoints[team] ??= Array.from({ length: labels.length }, () => 0);
    points.forEach((total, index) => {
      teamPoints[team][index] += total;
    });
  });

  const positionsFor = (points: Record<string, number[]>) => {
    const positions: Record<string, number[]> = Object.fromEntries(
      Object.keys(points).map((name) => [name, []]),
    );
    labels.forEach((_, roundIndex) => {
      const ranked = Object.keys(points).sort(
        (a, b) => points[b][roundIndex] - points[a][roundIndex] || a.localeCompare(b),
      );
      ranked.forEach((name, index) => positions[name].push(index + 1));
    });
    return positions;
  };
  const playerStory = rounds
    .map((session) => (isRow(session.race_story) ? session.race_story : {}))
    .find((story) => text(story.player_name, ""));

  return {
    labels,
    drivers: {
      points: driverPoints,
      positions: positionsFor(driverPoints),
      teams: driverTeams,
    },
    teams: { points: teamPoints, positions: positionsFor(teamPoints) },
    playerName: text(playerStory?.player_name, ""),
    playerTeam: text(playerStory?.player_team, ""),
  };
}

export function NativeWeekendViews({
  season,
  track,
  view,
  cat = "",
}: {
  season: number;
  track: string;
  view: string;
  cat?: string;
}) {
  const [owner, setOwner] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [practiceSessionId, setPracticeSessionId] = useState("");
  const [fuelSelectionBySession, setFuelSelectionBySession] = useState<Record<string, number[]>>(
    {},
  );
  const [fuelTargetLaps, setFuelTargetLaps] = useState("10");
  const [qualiGapMode, setQualiGapMode] = useState<"leader" | "next">("leader");
  const [qualiSectorMode, setQualiSectorMode] = useState(false);
  const [progressScope, setProgressScope] = useState<"drivers" | "teams">("drivers");
  const [progressVisibility, setProgressVisibility] = useState<{
    drivers: string[] | null;
    teams: string[] | null;
  }>({ drivers: null, teams: null });
  const career = getActiveCareer();

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error)
          console.error("Unable to resolve the signed-in user for native telemetry views.", error);
        setOwner(data.session?.user.id ?? null);
        setAuthReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Unable to resolve the signed-in user for native telemetry views.", error);
        setAuthReady(true);
      });
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setOwner(session?.user.id ?? null);
      setAuthReady(true);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const seasonView = view === "standings" || view === "progress";
  const selectedPattern = useMemo(
    () =>
      view === "practice"
        ? /practice/i
        : view === "quali-results"
          ? /quali|shootout/i
          : /race|sprint/i,
    [view],
  );
  const sessionsQuery = useQuery({
    ...weekendSessionsQuery(season, track, career, owner ?? ""),
    enabled: authReady && Boolean(owner) && !seasonView,
  });
  const weekendQuery = useQuery({
    ...weekendAnalysisQuery(season, track, career, owner ?? ""),
    enabled: authReady && Boolean(owner) && ["quali-results", "grid", "race-story"].includes(view),
  });
  const seasonQuery = useQuery({
    ...seasonAnalysisQuery(season, owner ?? "", career),
    enabled: authReady && Boolean(owner) && seasonView,
  });
  const candidateRows = useMemo(
    () =>
      view === "standings" || view === "progress"
        ? (seasonQuery.data ?? [])
        : view === "quali-results" || view === "grid" || view === "race-story"
          ? (weekendQuery.data ?? [])
          : (sessionsQuery.data ?? []),
    [view, seasonQuery.data, weekendQuery.data, sessionsQuery.data],
  );
  const practiceSessions = useMemo(() => {
    const rank = (session: Row) => {
      const label = `${text(session.category, "")} ${text(session.session_type, "")}`.toLowerCase();
      if (/\bp1\b|practice 1|fp1/.test(label)) return 1;
      if (/\bp2\b|practice 2|fp2/.test(label)) return 2;
      if (/\bp3\b|practice 3|fp3/.test(label)) return 3;
      if (/sprint/.test(label)) return 5;
      if (/race/.test(label)) return 6;
      return 4;
    };
    return candidateRows
      .filter((session) => matchesCategory(session, "", /practice/i))
      .sort((a, b) => rank(a) - rank(b));
  }, [candidateRows]);
  const qualifyingSessions = useMemo(
    () => candidateRows.filter((session) => matchesCategory(session, cat, /quali|shootout/i)),
    [candidateRows, cat],
  );
  const selectedSession = useMemo(() => {
    if (view === "practice") {
      return (
        practiceSessions.find((session) => sessionId(session) === practiceSessionId) ??
        practiceSessions[0] ??
        null
      );
    }
    const matches = candidateRows.filter((session) =>
      matchesCategory(session, cat, selectedPattern),
    );
    if (!cat && /race/i.test(selectedPattern.source)) {
      return (
        matches.find(
          (session) =>
            /race/i.test(`${text(session.category, "")} ${text(session.session_type, "")}`) &&
            !/sprint/i.test(`${text(session.category, "")} ${text(session.session_type, "")}`),
        ) ??
        matches[0] ??
        null
      );
    }
    return matches[0] ?? null;
  }, [candidateRows, cat, practiceSessionId, practiceSessions, selectedPattern, view]);
  const needsDetail = view === "data" || view === "practice" || view === "race-story";
  const detailQuery = useQuery({
    ...telemetryDetailQuery(
      typeof selectedSession?.id === "string" ? selectedSession.id : "",
      owner ?? "",
      career,
      season,
      track,
    ),
    enabled: authReady && Boolean(owner && selectedSession?.id && needsDetail),
  });
  const seasonSessions = useMemo(() => seasonQuery.data ?? [], [seasonQuery.data]);
  const standings = useMemo(() => calculateStandings(seasonSessions), [seasonSessions]);
  const progress = useMemo(() => calculateProgress(seasonSessions), [seasonSessions]);

  const loading =
    !authReady ||
    (seasonView ? seasonQuery.isLoading : sessionsQuery.isLoading) ||
    (["quali-results", "grid", "race-story"].includes(view) && weekendQuery.isLoading) ||
    (needsDetail && Boolean(selectedSession) && detailQuery.isLoading);
  const queryError =
    seasonQuery.error ?? sessionsQuery.error ?? weekendQuery.error ?? detailQuery.error;

  if (loading) return <p className="text-sm text-muted-foreground">Loading telemetry…</p>;
  if (!owner) return <p className="text-sm text-muted-foreground">Sign in to view telemetry.</p>;
  if (queryError) {
    return (
      <p
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
      >
        Unable to load this view: {telemetryQueryErrorMessage(queryError)}
      </p>
    );
  }

  if (view === "standings") {
    const rounds = scoringSessions(seasonSessions);
    const constructorMap = new Map<string, { name: string; points: number; drivers: string[] }>();
    standings.forEach((standing) => {
      const current = constructorMap.get(standing.team) ?? {
        name: standing.team,
        points: 0,
        drivers: [] as string[],
      };
      current.points += standing.points;
      current.drivers.push(standing.name);
      constructorMap.set(standing.team, current);
    });
    const constructors = [...constructorMap.values()].sort(
      (a, b) => b.points - a.points || a.name.localeCompare(b.name),
    );
    const roundCode = (session: Row) =>
      text(session.track_code, text(session.track_name, "—")).slice(0, 3).toUpperCase();
    const gap = (current: number, target: number) =>
      current === target ? "—" : `−${target - current}`;

    return (
      <div className="space-y-5">
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70 px-4 py-4 sm:px-5">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
                Championship
              </p>
              <h2 className="mt-1 text-lg font-black">Driver Standings</h2>
            </div>
            <span className="rounded-full border border-border bg-background/50 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              {standings.length} drivers · {rounds.length} rounds
            </span>
          </div>
          <p className="px-4 pt-3 text-[10px] text-muted-foreground sm:px-5">
            Swipe horizontally to follow each result by round.
          </p>
          <div className="overflow-x-auto p-3 sm:p-4">
            {standings.length ? (
              <table
                className="w-full border-separate border-spacing-0 text-left text-xs"
                style={{ minWidth: `${620 + rounds.length * 58}px` }}
              >
                <thead>
                  <tr className="text-[9px] uppercase tracking-wider text-muted-foreground">
                    <th className="sticky left-0 z-20 w-12 border-b border-border bg-card p-2 text-center">
                      #
                    </th>
                    <th className="sticky left-12 z-20 w-52 border-b border-border bg-card p-2">
                      Driver
                    </th>
                    {rounds.map((round, index) => (
                      <th
                        key={sessionId(round) || index}
                        className="w-14 border-b border-border bg-card p-2 text-center"
                        title={`${text(round.track_name)} · ${text(round.category)}`}
                      >
                        <span className="block text-[8px] text-muted-foreground">R{index + 1}</span>
                        <span className="block font-black text-foreground">{roundCode(round)}</span>
                        <span
                          className={`mx-auto mt-1 block w-fit rounded px-1 text-[8px] ${
                            /^sprint$/i.test(text(round.category, ""))
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-primary/15 text-primary"
                          }`}
                        >
                          {/^sprint$/i.test(text(round.category, "")) ? "S" : "R"}
                        </span>
                      </th>
                    ))}
                    <th className="border-b border-border bg-card p-2 text-right">PTS</th>
                    <th className="border-b border-border bg-card p-2 text-right">GAP</th>
                    <th className="border-b border-border bg-card p-2 text-right">LEADER</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((standing, index) => {
                    const ahead = index > 0 ? standings[index - 1].points : standing.points;
                    const leader = standings[0]?.points ?? standing.points;
                    return (
                      <tr
                        key={standing.name}
                        className={`group ${index === 0 ? "bg-amber-400/[0.04]" : "hover:bg-white/[0.025]"}`}
                      >
                        <td className="sticky left-0 z-10 border-b border-border/60 bg-card p-2 text-center">
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-md font-mono font-black ${
                              index === 0
                                ? "bg-[#FFD700]/15 text-[#FFD700]"
                                : index === 1
                                  ? "bg-[#C0C0C0]/15 text-[#C0C0C0]"
                                  : index === 2
                                    ? "bg-[#CD7F32]/15 text-[#CD7F32]"
                                    : "bg-white/5 text-muted-foreground"
                            }`}
                          >
                            {index + 1}
                          </span>
                        </td>
                        <td
                          className="sticky left-12 z-10 border-b border-border/60 bg-card p-2"
                          style={{ borderLeft: `3px solid ${teamColor(standing.team)}` }}
                        >
                          <span className="block truncate font-bold">{standing.name}</span>
                          <span className="block truncate text-[9px] text-muted-foreground">
                            {standing.team}
                          </span>
                        </td>
                        {rounds.map((round, roundIndex) => {
                          const result = standing.positions[roundIndex];
                          return (
                            <td
                              key={sessionId(round) || roundIndex}
                              className="border-b border-border/60 p-2 text-center"
                            >
                              <span
                                className={`inline-flex min-w-8 justify-center rounded px-1.5 py-1 font-mono text-[10px] font-bold ${
                                  result === 1
                                    ? "bg-[#FFD700]/15 text-[#FFD700]"
                                    : result === 2
                                      ? "bg-[#C0C0C0]/15 text-[#C0C0C0]"
                                      : result === 3
                                        ? "bg-[#CD7F32]/15 text-[#CD7F32]"
                                        : result === "DNF"
                                          ? "bg-red-500/10 text-red-300"
                                          : "text-muted-foreground"
                                }`}
                                title={result === "DNF" ? "Did not finish" : undefined}
                              >
                                {result === null ? "—" : result === "DNF" ? "DNF" : `P${result}`}
                              </span>
                            </td>
                          );
                        })}
                        <td className="border-b border-border/60 p-2 text-right font-mono text-sm font-black tabular-nums">
                          {standing.points}
                        </td>
                        <td className="border-b border-border/60 p-2 text-right font-mono text-[10px] text-muted-foreground">
                          {index === 0 ? "—" : gap(standing.points, ahead)}
                        </td>
                        <td className="border-b border-border/60 p-2 text-right font-mono text-[10px] text-muted-foreground">
                          {index === 0 ? "—" : gap(standing.points, leader)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="p-4 text-sm text-muted-foreground">
                No classification data is available for this season.
              </p>
            )}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border/70 px-4 py-4 sm:px-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
              Constructors
            </p>
            <h2 className="mt-1 text-lg font-black">Team Standings</h2>
          </div>
          <div className="overflow-x-auto p-3 sm:p-4">
            {constructors.length ? (
              <table className="w-full min-w-[42rem] text-left text-xs">
                <thead className="text-[9px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="p-2 text-center">#</th>
                    <th className="p-2">Team</th>
                    <th className="p-2">Drivers</th>
                    <th className="p-2 text-right">PTS</th>
                    <th className="p-2 text-right">GAP TO NEXT</th>
                    <th className="p-2 text-right">GAP TO LEADER</th>
                  </tr>
                </thead>
                <tbody>
                  {constructors.map((constructor, index) => (
                    <tr
                      key={constructor.name}
                      className="border-t border-border/60 hover:bg-white/[0.025]"
                    >
                      <td className="border-t border-border/60 p-2 text-center font-mono">
                        <span
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-md font-black ${
                            index === 0
                              ? "bg-[#FFD700]/15 text-[#FFD700]"
                              : index === 1
                                ? "bg-[#C0C0C0]/15 text-[#C0C0C0]"
                                : index === 2
                                  ? "bg-[#CD7F32]/15 text-[#CD7F32]"
                                  : "text-muted-foreground"
                          }`}
                        >
                          {index + 1}
                        </span>
                      </td>
                      <td
                        className="border-t border-border/60 p-2 font-bold"
                        style={{ borderLeft: `3px solid ${teamColor(constructor.name)}` }}
                      >
                        {constructor.name}
                      </td>
                      <td className="border-t border-border/60 p-2 text-muted-foreground">
                        {constructor.drivers.join(", ")}
                      </td>
                      <td className="border-t border-border/60 p-2 text-right font-mono font-bold">
                        {constructor.points}
                      </td>
                      <td className="border-t border-border/60 p-2 text-right font-mono text-muted-foreground">
                        {index === 0
                          ? "—"
                          : gap(constructor.points, constructors[index - 1].points)}
                      </td>
                      <td className="border-t border-border/60 p-2 text-right font-mono text-muted-foreground">
                        {index === 0 ? "—" : gap(constructor.points, constructors[0].points)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="p-4 text-sm text-muted-foreground">No constructor results available.</p>
            )}
          </div>
        </section>
      </div>
    );
  }

  if (view === "progress") {
    const points = progress[progressScope].points;
    const positions = progress[progressScope].positions;
    const finalPoints = (name: string) => points[name][points[name].length - 1] ?? 0;
    const keys = Object.keys(points).sort(
      (a, b) => finalPoints(b) - finalPoints(a) || a.localeCompare(b),
    );
    const defaultKey =
      progressScope === "drivers"
        ? (keys.find((key) => key.toLowerCase() === progress.playerName.toLowerCase()) ?? keys[0])
        : (keys.find((key) => key.toLowerCase() === progress.playerTeam.toLowerCase()) ?? keys[0]);
    const visibleKeys = progressVisibility[progressScope] ?? (defaultKey ? [defaultKey] : []);
    const makeChart = (kind: "points" | "positions"): ChartConfiguration => {
      const source = kind === "points" ? points : positions;
      const teamCounts = new Map<string, number>();
      return {
        type: "line",
        data: {
          labels: progress.labels,
          datasets: keys
            .filter((key) => visibleKeys.includes(key))
            .map((key) => {
              const team = progressScope === "teams" ? key : progress.drivers.teams[key];
              const teammateIndex = teamCounts.get(team) ?? 0;
              teamCounts.set(team, teammateIndex + 1);
              const color = teamColor(team);
              return {
                label: key,
                data: source[key],
                borderColor: color,
                backgroundColor: color,
                borderDash: progressScope === "drivers" && teammateIndex > 0 ? [6, 5] : [],
                borderWidth: 2,
                pointRadius: 2,
                pointHoverRadius: 4,
                tension: 0.15,
              };
            }),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "nearest", intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${item.parsed.y}` } },
          },
          scales: {
            x: {
              title: { display: true, text: "Round" },
              ticks: { maxRotation: 45, maxTicksLimit: 12 },
              grid: { color: "rgba(255,255,255,0.065)" },
            },
            y:
              kind === "points"
                ? {
                    beginAtZero: true,
                    title: { display: true, text: "Points" },
                    grid: { color: "rgba(255,255,255,0.065)" },
                  }
                : {
                    reverse: true,
                    min: 1,
                    max: keys.length || 1,
                    title: { display: true, text: "Position" },
                    ticks: { stepSize: 1, callback: (value) => `P${value}` },
                    grid: { color: "rgba(255,255,255,0.065)" },
                  },
          },
        },
      };
    };
    const pointsChart = makeChart("points");
    const positionsChart = makeChart("positions");
    const toggleVisible = (name: string) => {
      const next = new Set(visibleKeys);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      setProgressVisibility((current) => ({ ...current, [progressScope]: [...next] }));
    };
    return (
      <div className="space-y-5">
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70 px-4 py-4 sm:px-5">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
                Championship
              </p>
              <h2 className="mt-1 text-lg font-black">Season Progress</h2>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-background/50 p-1">
              {(["drivers", "teams"] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  onClick={() => setProgressScope(scope)}
                  className={`rounded-md px-3 py-1.5 text-xs font-bold capitalize transition ${
                    progressScope === scope
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {scope === "drivers" ? "Drivers" : "Teams"}
                </button>
              ))}
            </div>
          </div>
          {progress.labels.length ? (
            <div className="space-y-4 p-4 sm:p-5">
              <div className="rounded-lg border border-border/70 bg-background/35 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Choose lines to display
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setProgressVisibility((current) => ({
                          ...current,
                          [progressScope]: [...keys],
                        }))
                      }
                      className="rounded border border-border px-2 py-1 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                    >
                      Show all
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setProgressVisibility((current) => ({ ...current, [progressScope]: [] }))
                      }
                      className="rounded border border-border px-2 py-1 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                    >
                      Hide all
                    </button>
                  </div>
                </div>
                <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                  {keys.map((key) => {
                    const selected = visibleKeys.includes(key);
                    const team = progressScope === "teams" ? key : progress.drivers.teams[key];
                    const color = teamColor(team);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleVisible(key)}
                        className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                          selected
                            ? "border-white/20 bg-white/[0.06] text-foreground"
                            : "border-border/60 bg-transparent text-muted-foreground opacity-60"
                        }`}
                      >
                        <span
                          className="h-1 w-4 rounded-full"
                          style={{
                            background: color,
                            opacity: selected ? 1 : 0.45,
                          }}
                        />
                        {key}
                      </button>
                    );
                  })}
                </div>
              </div>
              {progress.labels.length ? (
                <div className="grid gap-4 xl:grid-cols-2">
                  <section className="rounded-lg border border-border/70 bg-background/25 p-3 sm:p-4">
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-wider">
                      Points progression
                    </h3>
                    <div className="h-72 sm:h-80">
                      <ChartCanvas config={pointsChart} />
                    </div>
                  </section>
                  <section className="rounded-lg border border-border/70 bg-background/25 p-3 sm:p-4">
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-wider">
                      Championship position by round
                    </h3>
                    <div className="h-72 sm:h-80">
                      <ChartCanvas config={positionsChart} />
                    </div>
                  </section>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              Upload race or sprint sessions for this season to see the progression.
            </p>
          )}
        </section>
      </div>
    );
  }

  if (!selectedSession) {
    return (
      <p className="text-sm text-muted-foreground">
        No matching session is available for this weekend.
      </p>
    );
  }

  const detail = detailQuery.data ?? selectedSession;
  const story = isRow(selectedSession.race_story) ? selectedSession.race_story : {};
  const lapRows = rows(detail.lap_history);
  const stintRows = rows(detail.stints);

  if (view === "quali-results") {
    const segments = [...qualifyingSessions].sort(
      (a, b) =>
        qualifyingSegmentRank(a) - qualifyingSegmentRank(b) ||
        text(a.session_type, "").localeCompare(text(b.session_type, "")),
    );
    const playerName = text(
      isRow(selectedSession.race_story) ? selectedSession.race_story.player_name : null,
      text(selectedSession.driver_name, ""),
    );
    return (
      <div className="space-y-4">
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-gradient-to-r from-card to-primary/5 p-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
              Session results
            </p>
            <h2 className="mt-1 text-base font-black">Qualifying / Shootout</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setQualiGapMode((mode) => (mode === "leader" ? "next" : "leader"))}
              className="rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-foreground transition hover:border-primary/50 hover:bg-white/[0.08]"
            >
              Gap to {qualiGapMode === "leader" ? "next" : "leader"}
            </button>
            <button
              type="button"
              onClick={() => setQualiSectorMode((showing) => !showing)}
              className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                qualiSectorMode
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-white/15 bg-white/[0.04] text-foreground hover:bg-white/[0.08]"
              }`}
            >
              {qualiSectorMode ? "Show best lap" : "Show sectors"}
            </button>
          </div>
        </section>
        {segments.length ? (
          segments.map((segment, index) => (
            <QualifyingResultsTable
              key={sessionId(segment) || index}
              rows={rows(segment.results)}
              title={text(segment.session_type, text(segment.category, "Qualifying"))}
              gapMode={qualiGapMode}
              showSectors={qualiSectorMode}
              highlightName={playerName}
            />
          ))
        ) : (
          <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            No qualifying or shootout results are stored for this weekend.
          </p>
        )}
      </div>
    );
  }

  if (view === "grid") {
    const segmentOrder = [...qualifyingSessions].sort(
      (a, b) => qualifyingSegmentRank(b) - qualifyingSegmentRank(a),
    );
    const qualifyingPosition = new Map<string, number>();
    const qualifyingResult = new Map<string, Row>();
    segmentOrder.forEach((segment) => {
      rows(segment.results)
        .sort((a, b) => (number(a.position) ?? 999) - (number(b.position) ?? 999))
        .forEach((result) => {
          const key = text(result.name, "").trim().toLowerCase();
          const position = number(result.position);
          if (!key || position === null || qualifyingPosition.has(key)) return;
          qualifyingPosition.set(key, position);
          qualifyingResult.set(key, result);
        });
    });
    let gridRows = rows(story.starting_grid).sort(
      (a, b) => (number(a.position) ?? 999) - (number(b.position) ?? 999),
    );
    if (!gridRows.length) {
      const byPosition = new Set<number>();
      const byDriver = new Set<string>();
      gridRows = [];
      segmentOrder.forEach((segment) => {
        rows(segment.results)
          .sort((a, b) => (number(a.position) ?? 999) - (number(b.position) ?? 999))
          .forEach((result) => {
            const position = number(result.position);
            const name = text(result.name, "");
            if (
              position === null ||
              position < 1 ||
              !name ||
              byPosition.has(position) ||
              byDriver.has(name.toLowerCase())
            ) {
              return;
            }
            byPosition.add(position);
            byDriver.add(name.toLowerCase());
            gridRows.push({
              position,
              name,
              team: text(result.team, ""),
              time: result.best_lap ?? result.q1 ?? result.q2 ?? result.q3 ?? "",
            });
          });
      });
      gridRows.sort((a, b) => (number(a.position) ?? 999) - (number(b.position) ?? 999));
    }
    if (!gridRows.length) {
      return (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          No grid is available yet. Upload qualifying or sprint shootout telemetry to build the
          weekend lineup.
        </p>
      );
    }
    const playerName = text(story.player_name, text(selectedSession.driver_name, ""))
      .trim()
      .toLowerCase();
    const hasPenalty = (entry: Row) => {
      const name = text(entry.name, "").trim().toLowerCase();
      const originalGridPosition = number(entry.position);
      const originalQualifyingPosition = qualifyingPosition.get(name);
      return Boolean(
        originalGridPosition !== null &&
        originalQualifyingPosition !== undefined &&
        originalGridPosition > originalQualifyingPosition &&
        gridRows.some((other) => {
          const otherQualifyingPosition = qualifyingPosition.get(
            text(other.name, "").trim().toLowerCase(),
          );
          return (
            otherQualifyingPosition !== undefined &&
            otherQualifyingPosition > originalQualifyingPosition &&
            (number(other.position) ?? 999) < originalGridPosition
          );
        }),
      );
    };
    const source = rows(story.starting_grid).length
      ? "Actual race start order"
      : `Rebuilt from ${text(segmentOrder[0]?.session_type, "qualifying")}`;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-border bg-card px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            🚦 {gridRows.length} cars
          </span>
          <span className="rounded-full border border-border bg-card px-3 py-1.5 text-[10px] font-semibold text-muted-foreground">
            {source}
          </span>
        </div>
        <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.035)_0_2px,transparent_2px_28px)] bg-[#09090b] p-3 sm:p-5">
          <div className="space-y-2.5">
            {gridRows.map((entry, index) => {
              const name = text(entry.name, "Driver");
              const key = name.trim().toLowerCase();
              const position = number(entry.position) ?? index + 1;
              const team = text(entry.team, "Unassigned");
              const color = teamColor(team);
              const result = qualifyingResult.get(key);
              const bestTime =
                entry.time ?? result?.best_lap ?? result?.q1 ?? result?.q2 ?? result?.q3;
              const penalized = hasPenalty(entry);
              const isPlayer = key === playerName;
              return (
                <div
                  key={`${position}-${key}`}
                  className={`grid w-full grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-white/10 px-3 py-2.5 transition hover:translate-x-1 sm:w-[min(100%,34rem)] ${
                    position % 2 === 0 ? "sm:ml-auto" : ""
                  } ${isPlayer ? "ring-1 ring-primary/60" : ""}`}
                  style={{
                    borderLeft: `4px solid ${color}`,
                    background: `linear-gradient(90deg, ${color}26, rgba(255,255,255,0.035))`,
                  }}
                >
                  <span
                    className={`text-center font-mono text-lg font-black ${
                      position === 1
                        ? "text-[#FFD700]"
                        : position === 2
                          ? "text-[#C0C0C0]"
                          : position === 3
                            ? "text-[#CD7F32]"
                            : "text-foreground"
                    }`}
                  >
                    P{position}
                  </span>
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-extrabold tracking-wide">{name}</span>
                      {isPlayer && (
                        <span className="rounded bg-primary/20 px-1.5 py-0.5 text-[8px] font-bold uppercase text-primary">
                          You
                        </span>
                      )}
                      {penalized && (
                        <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[8px] font-black uppercase text-amber-300">
                          Penalty
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
                      {team}
                    </span>
                  </span>
                  <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {bestTime ? formatTime(bestTime) : "—"}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-4 border-t-2 border-dashed border-white/20 pt-3 text-center text-[9px] font-black uppercase tracking-[0.3em] text-white/40">
            Start / Finish
          </div>
        </div>
      </div>
    );
  }

  if (view === "race-story") {
    const positionHistory = rows(story.position_history);
    const classification = rows(story.classification).sort(
      (a, b) => (number(a.position) ?? 999) - (number(b.position) ?? 999),
    );
    const playerName = text(story.player_name, text(selectedSession.driver_name, ""));
    const playerNameKey = playerName.trim().toLowerCase();
    const playerResult = classification.find(
      (result) => text(result.name, "").trim().toLowerCase() === playerNameKey,
    );
    const playerTeam = text(story.player_team, text(playerResult?.team, ""));
    const playerAccent = teamColor(playerTeam);
    const startingPosition =
      number(selectedSession.starting_position ?? selectedSession.starting_pos) ??
      number(
        rows(story.starting_grid).find(
          (entry) => text(entry.name, "").trim().toLowerCase() === playerNameKey,
        )?.position,
      );
    const finishingPosition =
      number(selectedSession.finishing_position ?? selectedSession.finishing_pos) ??
      number(playerResult?.position);
    const positionsGained =
      startingPosition !== null && finishingPosition !== null
        ? startingPosition - finishingPosition
        : null;
    const overtakesMade = collapseOvertakeEvents(story.overtakes_made);
    const overtakesSuffered = collapseOvertakeEvents(story.overtakes_suffered);
    const fastestLap = isRow(story.fastest_lap) ? story.fastest_lap : null;
    const stints = stintRows.map(stintDetails);
    const podiumDrivers = rows(story.podium)
      .filter((driver) => text(driver.name, "").trim().toLowerCase() !== playerNameKey)
      .sort((a, b) => (number(a.final) ?? 999) - (number(b.final) ?? 999))
      .slice(0, 3)
      .map((driver) => ({
        name: text(driver.name, "Driver"),
        final: number(driver.final),
        team: text(driver.team, ""),
        history: rows(driver.history),
      }));
    const positionDrivers = [
      {
        name: playerName,
        final: finishingPosition,
        history: positionHistory,
        team: playerTeam,
        isPlayer: true,
      },
      ...podiumDrivers.map((driver) => ({ ...driver, isPlayer: false })),
    ].filter((driver) => driver.history.length > 0);
    const positionLaps = [
      ...new Set(
        positionDrivers.flatMap((driver) =>
          driver.history
            .map((entry) => number(entry.lap))
            .filter((lap): lap is number => lap !== null),
        ),
      ),
    ].sort((a, b) => a - b);
    const speedTraps = rows(story.speed_traps)
      .map((entry) => ({
        name: text(entry.name, "Driver"),
        team: text(entry.team, ""),
        kmph: number(entry.kmph),
      }))
      .filter(
        (entry): entry is { name: string; team: string; kmph: number } =>
          entry.kmph !== null && entry.kmph > 0,
      )
      .sort((a, b) => b.kmph - a.kmph);
    const playerTopSpeed = speedTraps.find(
      (entry) => entry.name.trim().toLowerCase() === playerNameKey,
    );
    const fastestSpeed = speedTraps[0]?.kmph ?? null;
    const battleCounts = new Map<
      string,
      { name: string; made: number; lost: number; count: number }
    >();
    const addBattles = (events: LapOvertakeEvent[], kind: "made" | "lost") => {
      events.forEach((event) => {
        const name = text(event.opponent, "Unknown rival");
        const key = name.trim().toLowerCase();
        const battle = battleCounts.get(key) ?? { name, made: 0, lost: 0, count: 0 };
        battle[kind] += 1;
        battle.count += 1;
        battleCounts.set(key, battle);
      });
    };
    addBattles(overtakesMade, "made");
    addBattles(overtakesSuffered, "lost");
    const notableBattles = [...battleCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5);
    const raceLapCount = Math.max(
      lapRows.length,
      ...positionHistory.map((entry) => number(entry.lap) ?? 0),
      ...overtakesMade.map((entry) => number(entry.lap) ?? 0),
      ...overtakesSuffered.map((entry) => number(entry.lap) ?? 0),
    );
    const overtakeLaps = Array.from({ length: raceLapCount }, (_, index) => index + 1);
    const overtakesChart: ChartConfiguration = {
      type: "bar",
      data: {
        labels: overtakeLaps,
        datasets: [
          {
            label: "Overtakes made",
            data: overtakeLaps.map(
              (lap) => overtakesMade.filter((event) => number(event.lap) === lap).length,
            ),
            backgroundColor: "rgba(61,220,132,0.82)",
            borderColor: "#3ddc84",
            borderWidth: 1,
          },
          {
            label: "Positions lost",
            data: overtakeLaps.map(
              (lap) => -overtakesSuffered.filter((event) => number(event.lap) === lap).length,
            ),
            backgroundColor: "rgba(255,45,45,0.82)",
            borderColor: "#ff2d2d",
            borderWidth: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "bottom" },
          tooltip: {
            callbacks: {
              label: (item) => `${item.dataset.label}: ${Math.abs(item.parsed.y)}`,
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            title: { display: true, text: "Lap" },
            grid: { display: false },
            ticks: { maxTicksLimit: 12 },
          },
          y: {
            stacked: true,
            title: { display: true, text: "Passes" },
            grid: { color: "rgba(255,255,255,0.065)" },
            ticks: { callback: (value) => String(Math.abs(Number(value))) },
          },
        },
      },
    };
    const positionChart: ChartConfiguration = {
      type: "line",
      data: {
        labels: positionLaps,
        datasets: positionDrivers.map((driver, index) => {
          const color = driver.isPlayer
            ? playerAccent || "#e10600"
            : (["#ffc847", "#c084fc", "#3ddc84"][index - 1] ?? "#ff2d2d");
          return {
            label: driver.isPlayer
              ? `${driver.name} (You)`
              : `${driver.name} (P${driver.final ?? "—"})`,
            data: positionLaps.map(
              (lap) =>
                number(driver.history.find((entry) => number(entry.lap) === lap)?.position) ?? null,
            ),
            borderColor: color,
            backgroundColor: color,
            borderWidth: driver.isPlayer ? 2.5 : 1.5,
            borderDash: driver.isPlayer ? [] : [4, 4],
            tension: 0.18,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: false,
            spanGaps: false,
          };
        }),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: positionDrivers.length > 1, position: "bottom" },
          tooltip: {
            callbacks: {
              title: (items) => `Lap ${items[0]?.label ?? "—"}`,
              label: (item) => `Position P${item.parsed.y}`,
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: "Lap" },
            grid: { color: "rgba(255,255,255,0.065)" },
            ticks: { maxTicksLimit: 12 },
          },
          y: {
            reverse: true,
            min: 1,
            max: Math.max(
              1,
              classification.length,
              ...positionDrivers.flatMap((driver) =>
                driver.history.map((entry) => number(entry.position) ?? 1),
              ),
            ),
            title: { display: true, text: "Position" },
            grid: { color: "rgba(255,255,255,0.065)" },
            ticks: {
              stepSize: classification.length <= 12 ? 1 : 2,
              callback: (value) => `P${value}`,
            },
          },
        },
      },
    };
    return (
      <div className="space-y-5">
        <section
          className="relative isolate overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#171114] via-[#111114] to-[#0c1118] p-4 shadow-2xl shadow-black/30 sm:p-6"
          style={{ borderColor: `${playerAccent}55` }}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-20 h-56 w-56 rounded-full blur-3xl"
            style={{ backgroundColor: `${playerAccent}25` }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-1"
            style={{ background: `linear-gradient(180deg, ${playerAccent}, #ffc847)` }}
          />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
                Race debrief
                <span className="h-px w-8 bg-primary/50" />
                {text(selectedSession.session_type, text(selectedSession.category, "Race"))}
              </p>
              <h2 className="mt-1 text-xl font-black sm:text-2xl">{playerName}</h2>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {playerTeam && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-white/75">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: playerAccent }}
                    />
                    {playerTeam}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  Started {startingPosition === null ? "—" : `P${startingPosition}`}
                  <span className="mx-2 text-primary">→</span>
                  Finished {finishingPosition === null ? "—" : `P${finishingPosition}`}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {positionsGained !== null && (
                <span
                  className={`rounded-full border px-3 py-1.5 font-mono text-xs font-bold ${
                    positionsGained > 0
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : positionsGained < 0
                        ? "border-red-500/30 bg-red-500/10 text-red-300"
                        : "border-border bg-background/60 text-muted-foreground"
                  }`}
                >
                  {positionsGained > 0
                    ? `▲ +${positionsGained} places`
                    : positionsGained < 0
                      ? `▼ ${positionsGained} places`
                      : "— No position change"}
                </span>
              )}
              {finishingPosition !== null && (
                <span className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 font-mono text-xl font-black text-primary">
                  P{finishingPosition}
                </span>
              )}
            </div>
          </div>
          <div className="relative mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <StoryStat label="Race distance" value={`${lapRows.length} laps`} />
            <StoryStat
              label="Overtakes"
              value={`${overtakesMade.length} made · ${overtakesSuffered.length} lost`}
            />
            <StoryStat
              label="Fastest lap"
              value={
                fastestLap
                  ? `${text(fastestLap.lap_time_str, "—")} · L${number(fastestLap.lap) ?? "—"}`
                  : "Not recorded"
              }
              detail={fastestLap ? text(fastestLap.name, "") : undefined}
            />
            <StoryStat
              label="Top speed"
              value={playerTopSpeed ? `${playerTopSpeed.kmph} km/h` : "Not recorded"}
              detail={
                playerTopSpeed
                  ? `P${speedTraps.indexOf(playerTopSpeed) + 1} · ${fastestSpeed} km/h fastest`
                  : undefined
              }
            />
          </div>
        </section>

        {stints.length > 0 && (
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
              <div>
                <h2 className="text-sm font-bold">Tyre strategy</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {stints.length} stints
                  {number(playerResult?.pits) !== null
                    ? ` · ${number(playerResult?.pits)} pit stops`
                    : ""}
                </p>
              </div>
              <span className="font-mono text-[10px] text-muted-foreground">
                LAP 1–{Math.max(...stints.map((stint) => stint.endLap ?? stint.laps))}
              </span>
            </div>
            <div className="p-4 sm:p-5">
              <div className="flex h-16 overflow-hidden rounded-lg border border-border/70">
                {stints.map((stint) => (
                  <div
                    key={stint.index}
                    data-stint={stint.index + 1}
                    title={`${stint.compound} · L${stint.startLap ?? "?"}–L${stint.endLap ?? "?"}`}
                    aria-label={`Stint ${stint.index + 1}: ${stint.compound}, lap ${stint.startLap ?? "unknown"} to ${stint.endLap ?? "unknown"}`}
                    className="flex min-w-0 items-center justify-center border-r border-black/30 px-2 text-center last:border-r-0"
                    style={{
                      flex: `${stint.laps} 1 0%`,
                      backgroundColor: stint.color,
                      color: stint.textColor,
                    }}
                  >
                    <span className="min-w-0">
                      <strong className="block truncate text-xs uppercase tracking-wide">
                        {stint.compound}
                      </strong>
                      <span className="block font-mono text-[10px] opacity-80">
                        L{stint.startLap ?? "?"}–L{stint.endLap ?? "?"}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {positionHistory.length > 0 && (
          <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">Top 3 position changes</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Lap-by-lap position battle for you and the podium finishers.
                </p>
              </div>
              <span className="rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 font-mono text-[10px] font-bold text-primary">
                P1 is at the top
              </span>
            </div>
            <div className="mb-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {positionDrivers.map((driver, index) => {
                const start = number(driver.history[0]?.position);
                const last = driver.history[driver.history.length - 1];
                const finish = driver.final ?? number(last?.position);
                const change = start !== null && finish !== null ? start - finish : null;
                const color = driver.isPlayer
                  ? playerAccent
                  : (["#ffc847", "#c084fc", "#3ddc84"][index - 1] ?? "#ff2d2d");
                return (
                  <div
                    key={`${driver.name}-${index}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/45 px-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold">{driver.name}</span>
                      <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
                        P{start ?? "—"} → P{finish ?? "—"}
                      </span>
                    </span>
                    <span
                      className="shrink-0 rounded px-2 py-1 font-mono text-[10px] font-bold"
                      style={{ backgroundColor: `${color}22`, color }}
                    >
                      {change === null
                        ? "—"
                        : change > 0
                          ? `+${change}`
                          : change < 0
                            ? `${change}`
                            : "±0"}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="h-56 sm:h-72">
              <ChartCanvas config={positionChart} />
            </div>
          </section>
        )}

        {(overtakesMade.length > 0 || overtakesSuffered.length > 0) && (
          <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-4">
              <h2 className="text-sm font-bold">Overtakes & battles</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Same-rival records on a lap count as one move; rapid side-by-side swaps have no
                separate timing in the session data.
              </p>
            </div>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(14rem,1fr)]">
              <div className="h-60 sm:h-72">
                <ChartCanvas config={overtakesChart} />
              </div>
              <div className="rounded-lg border border-border/70 bg-background/35 p-3">
                <h3 className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Most battled
                </h3>
                {notableBattles.length ? (
                  <ol className="space-y-2">
                    {notableBattles.map((battle, index) => (
                      <li
                        key={battle.name}
                        className="flex items-center justify-between gap-2 border-b border-border/50 pb-2 last:border-0 last:pb-0"
                      >
                        <span className="min-w-0 truncate text-xs">
                          <span className="mr-2 font-mono text-muted-foreground">{index + 1}.</span>
                          {battle.name}
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block font-mono text-xs font-bold">{battle.count}×</span>
                          <span className="block text-[9px] text-muted-foreground">
                            {battle.made} passed · {battle.lost} lost
                          </span>
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-muted-foreground">No rival battles recorded.</p>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
            <div>
              <h2 className="text-sm font-bold">Speed-trap leaderboard</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Highest recorded speed for each driver.
              </p>
            </div>
            {fastestSpeed !== null && (
              <span className="rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 font-mono text-xs font-bold text-primary">
                {fastestSpeed} km/h
              </span>
            )}
          </div>
          {speedTraps.length ? (
            <div className="max-h-80 overflow-y-auto p-3 sm:p-4">
              {speedTraps.map((entry, index) => {
                const isPlayer = entry.name.trim().toLowerCase() === playerNameKey;
                const relative = fastestSpeed ? (entry.kmph / fastestSpeed) * 100 : 0;
                const delta = fastestSpeed === null ? 0 : entry.kmph - fastestSpeed;
                return (
                  <div
                    key={`${entry.name}-${index}`}
                    className={`grid grid-cols-[2rem_minmax(5rem,1fr)_minmax(4rem,0.7fr)_auto] items-center gap-2 rounded-md px-2 py-2 text-xs ${
                      isPlayer ? "bg-primary/10" : "hover:bg-white/[0.03]"
                    }`}
                  >
                    <span className="font-mono text-muted-foreground">{index + 1}</span>
                    <span className="min-w-0 truncate font-semibold">
                      {entry.name}
                      {isPlayer && (
                        <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[8px] uppercase text-primary">
                          You
                        </span>
                      )}
                    </span>
                    <span className="truncate text-[10px] text-muted-foreground" title={entry.team}>
                      {entry.team}
                    </span>
                    <span className="text-right font-mono tabular-nums">
                      <span className="block font-bold">{entry.kmph} km/h</span>
                      <span className="block text-[9px] text-muted-foreground">
                        {delta === 0 ? "Leader" : `Δ ${delta} km/h`}
                      </span>
                    </span>
                    <span className="col-span-4 h-1 overflow-hidden rounded-full bg-white/5">
                      <span
                        className={`block h-full rounded-full ${isPlayer ? "bg-primary" : "bg-white/35"}`}
                        style={{ width: `${relative}%` }}
                      />
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              No speed-trap data was recorded for this race.
            </p>
          )}
        </section>

        {classification.length > 0 && (
          <ResultTable
            rows={classification}
            title="Final classification"
            subtitle={`${classification.length} drivers`}
            highlightName={playerName}
            fastestLapName={text(fastestLap?.name, "")}
          />
        )}
      </div>
    );
  }

  if (view === "practice") {
    const practiceLaps = [...lapRows].sort(
      (a, b) => (number(a.lap) ?? 999) - (number(b.lap) ?? 999),
    );
    const consumedByLap = new Map<number, number | null>();
    practiceLaps.forEach((lap, index) => {
      const lapNumber = number(lap.lap);
      if (lapNumber !== null) {
        consumedByLap.set(
          lapNumber,
          fuelConsumedBetween(practiceLaps[index - 1]?.fuel_kg, lap.fuel_kg),
        );
      }
    });
    const practiceKey = sessionId(selectedSession) || `${season}-${track}`;
    const lapNumbers = practiceLaps
      .map((lap) => number(lap.lap))
      .filter((lap): lap is number => lap !== null);
    const selectedFuelLaps = fuelSelectionBySession[practiceKey] ?? [];
    const selectedSet = new Set(selectedFuelLaps);
    const selectedFuelReadings = selectedFuelLaps
      .map((lap) => consumedByLap.get(lap))
      .filter((value): value is number => value !== null && value !== undefined);
    const averageFuelPerLap = selectedFuelReadings.length
      ? selectedFuelReadings.reduce((sum, value) => sum + value, 0) / selectedFuelReadings.length
      : null;
    const targetLapCount = number(fuelTargetLaps);
    const fuelNeeded =
      averageFuelPerLap !== null && targetLapCount !== null && targetLapCount > 0
        ? averageFuelPerLap * targetLapCount
        : null;
    const totalFuelUsed = [...consumedByLap.values()]
      .filter((value): value is number => value !== null)
      .reduce((sum, value) => sum + value, 0);
    const raceLaps = trackRaceLength(track);
    const togglePracticeLap = (lap: number, selected: boolean) => {
      setFuelSelectionBySession((current) => {
        const next = new Set(current[practiceKey] ?? []);
        if (selected) next.add(lap);
        else next.delete(lap);
        return { ...current, [practiceKey]: [...next].sort((a, b) => a - b) };
      });
    };
    const rawStints = stintRows.length
      ? stintRows
      : practiceLaps.reduce<Row[]>((stints, lap) => {
          const compound = text(lap.current_tyre_compound, "Unknown tyre");
          const previous = stints[stints.length - 1];
          const lapNumber = number(lap.lap);
          if (previous && text(previous.compound) === compound && Number(lap.pit_status) !== 1) {
            previous["end-lap"] = lapNumber;
            previous["stint-length"] = (number(previous["stint-length"]) ?? 0) + 1;
          } else {
            stints.push({
              compound,
              "start-lap": lapNumber,
              "end-lap": lapNumber,
              "stint-length": 1,
            });
          }
          return stints;
        }, []);
    const practiceStints = rawStints.map((stint, index) => {
      const details = stintDetails(stint, index);
      const lapsInStint = practiceLaps.filter((lap) => {
        const lapNumber = number(lap.lap);
        return (
          lapNumber !== null &&
          (details.startLap === null || lapNumber >= details.startLap) &&
          (details.endLap === null || lapNumber <= details.endLap)
        );
      });
      const lapSeconds = lapsInStint
        .map((lap) => timeSeconds(lap.lap_time))
        .filter((time): time is number => time !== null && time > 0);
      const fuelValues = lapsInStint
        .map((lap) => consumedByLap.get(number(lap.lap) ?? -1))
        .filter((value): value is number => value !== null && value !== undefined);
      const wearByWheel = ["FL", "FR", "RL", "RR"].map((wheel) => {
        const values = lapsInStint
          .map((lap) => (isRow(lap.tyre_wear) ? number(lap.tyre_wear[wheel]) : null))
          .filter((value): value is number => value !== null);
        return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
      });
      return {
        ...details,
        lapCount: lapsInStint.length,
        averageLap:
          lapSeconds.length > 0
            ? lapSeconds.reduce((sum, value) => sum + value, 0) / lapSeconds.length
            : null,
        averageFuel:
          fuelValues.length > 0
            ? fuelValues.reduce((sum, value) => sum + value, 0) / fuelValues.length
            : null,
        wearByWheel,
      };
    });
    const lapTimes = practiceLaps
      .map((lap) => timeSeconds(lap.lap_time))
      .filter((time): time is number => time !== null);
    const best = lapTimes.length ? Math.min(...lapTimes) : null;
    const sessionName = text(
      selectedSession.session_type,
      text(selectedSession.category, "Practice"),
    );
    return (
      <div className="space-y-5">
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70 bg-gradient-to-r from-card to-primary/5 p-4 sm:px-5">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
                Track preparation
              </p>
              <h2 className="mt-1 text-lg font-black">Practice Review</h2>
            </div>
            <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Session
              <select
                aria-label="Practice session"
                value={practiceKey}
                onChange={(event) => setPracticeSessionId(event.currentTarget.value)}
                className="max-w-48 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold normal-case tracking-normal text-foreground"
              >
                {practiceSessions.map((session, index) => (
                  <option key={sessionId(session) || index} value={sessionId(session)}>
                    {text(session.session_type, text(session.category, "Practice"))}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-2 p-4 sm:grid-cols-3 sm:px-5">
            <Metric label="Best lap" value={formatTime(best)} />
            <Metric label="Laps recorded" value={String(practiceLaps.length)} />
            <Metric label="Fuel measured" value={`${totalFuelUsed.toFixed(2)} kg`} />
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border/70 px-4 py-3 sm:px-5">
            <h3 className="text-sm font-bold">Fuel calculator</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Select representative laps below; fuel use is calculated from positive drops between
              consecutive fuel readings.
            </p>
          </div>
          <div className="grid gap-3 p-4 lg:grid-cols-[1fr_1.2fr_1fr]">
            <div className="rounded-lg border border-border bg-background/45 p-3">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                Average selected fuel use
              </p>
              <p className="mt-2 font-mono text-lg font-black text-primary tabular-nums">
                {averageFuelPerLap === null ? "—" : `${averageFuelPerLap.toFixed(3)} kg/lap`}
              </p>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {selectedFuelLaps.length
                  ? `${selectedFuelReadings.length}/${selectedFuelLaps.length} selected laps measured`
                  : "Select lap rows to calculate an average."}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background/45 p-3">
              <label
                htmlFor={`fuel-target-${practiceKey}`}
                className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground"
              >
                Target race distance
              </label>
              <div className="mt-2 flex items-center gap-2">
                <input
                  id={`fuel-target-${practiceKey}`}
                  aria-label="Target laps for fuel estimate"
                  type="number"
                  min={1}
                  step={1}
                  value={fuelTargetLaps}
                  onChange={(event) => setFuelTargetLaps(event.currentTarget.value)}
                  className="min-w-0 flex-1 rounded-lg border border-primary/30 bg-background px-3 py-2 font-mono text-sm font-bold text-foreground outline-none focus:border-primary"
                />
                <span className="text-xs text-muted-foreground">laps</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[
                  { label: "25%", laps: raceLaps ? Math.round(raceLaps * 0.25) : null },
                  { label: "50%", laps: raceLaps ? Math.round(raceLaps * 0.5) : null },
                  { label: "Full", laps: raceLaps },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={preset.laps === null}
                    onClick={() => preset.laps && setFuelTargetLaps(String(preset.laps))}
                    className="rounded-full border border-border px-2.5 py-1 text-[9px] font-bold text-muted-foreground transition hover:border-primary/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {preset.label}
                    {preset.laps ? ` · ${preset.laps} laps` : ""}
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-primary/25 bg-gradient-to-br from-primary/10 to-transparent p-3">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                Estimated fuel needed
              </p>
              <p className="mt-2 font-mono text-2xl font-black tabular-nums">
                {fuelNeeded === null ? "—" : `${fuelNeeded.toFixed(2)} kg`}
              </p>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {fuelNeeded === null
                  ? "Choose laps with measured fuel consumption."
                  : `${averageFuelPerLap!.toFixed(3)} kg/lap × ${targetLapCount} laps`}
              </p>
            </div>
          </div>
        </section>

        {practiceStints.length > 0 && (
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border/70 px-4 py-3 sm:px-5">
              <h3 className="text-sm font-bold">Stint summary · {sessionName}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[54rem] text-left text-xs">
                <thead className="bg-white/[0.025] text-[9px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="p-3">Stint</th>
                    <th className="p-3">Compound</th>
                    <th className="p-3 text-center">Laps</th>
                    <th className="p-3 text-right">Avg lap</th>
                    <th className="p-3 text-right">Avg fuel / lap</th>
                    <th className="p-3 text-right">FL / FR / RL / RR wear</th>
                  </tr>
                </thead>
                <tbody>
                  {practiceStints.map((stint) => (
                    <tr key={stint.index} className="border-t border-border/70">
                      <td className="p-3 font-mono font-bold">S{stint.index + 1}</td>
                      <td className="p-3">
                        <span
                          className="rounded-full border px-2 py-1 text-[9px] font-bold uppercase"
                          style={{
                            borderColor: `${stint.color}66`,
                            color: stint.color,
                            backgroundColor: `${stint.color}18`,
                          }}
                        >
                          {stint.compound}
                        </span>
                      </td>
                      <td className="p-3 text-center font-mono">
                        {stint.lapCount} · L{stint.startLap ?? "?"}–{stint.endLap ?? "?"}
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums">
                        {stint.averageLap === null ? "—" : formatTime(stint.averageLap)}
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums">
                        {stint.averageFuel === null ? "—" : `${stint.averageFuel.toFixed(3)} kg`}
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums">
                        {stint.wearByWheel
                          .map((value) => (value === null ? "—" : value.toFixed(1)))
                          .join(" / ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
            <div>
              <h3 className="text-sm font-bold">Lap-by-lap practice data</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Check laps to include them in the fuel average.
              </p>
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">
              {selectedSet.size} selected
            </span>
          </div>
          <LapTable
            laps={practiceLaps}
            fuelSelection={{
              selected: selectedFuelLaps,
              allLaps: lapNumbers,
              consumedByLap,
              onToggleLap: togglePracticeLap,
              onToggleAll: (selected) =>
                setFuelSelectionBySession((current) => ({
                  ...current,
                  [practiceKey]: selected ? lapNumbers : [],
                })),
            }}
          />
        </section>
      </div>
    );
  }

  if (view === "data") return <LapTable laps={lapRows} />;
  return <p className="text-sm text-muted-foreground">This native view is not available.</p>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

function ResultTable({
  rows: results,
  showSectors = false,
  title,
  subtitle,
  highlightName,
  fastestLapName,
}: {
  rows: Row[];
  showSectors?: boolean;
  title?: string;
  subtitle?: string;
  highlightName?: string;
  fastestLapName?: string;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-bold">{title}</h2>
          {subtitle && (
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              {subtitle}
            </span>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="p-3">Pos</th>
              <th className="p-3">Driver</th>
              <th className="p-3">Team</th>
              <th className="p-3">Best lap</th>
              {showSectors && (
                <>
                  <th className="p-3">S1</th>
                  <th className="p-3">S2</th>
                  <th className="p-3">S3</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {results.map((result, index) => {
              const name = text(result.name, "driver");
              const nameKey = name.trim().toLowerCase();
              const position = number(result.position);
              const player =
                Boolean(highlightName) && nameKey === highlightName?.trim().toLowerCase();
              const fastest =
                Boolean(fastestLapName) && nameKey === fastestLapName?.trim().toLowerCase();
              return (
                <tr
                  key={`${name}-${index}`}
                  className={`border-t border-border/70 transition-colors hover:bg-white/[0.03] ${
                    player ? "bg-primary/10" : ""
                  }`}
                >
                  <td className="p-3">
                    <span
                      className={`inline-flex min-w-10 justify-center rounded px-2 py-1 font-mono text-xs font-bold ${
                        position === 1
                          ? "bg-[#FFD700]/15 text-[#FFD700]"
                          : position === 2
                            ? "bg-[#C0C0C0]/15 text-[#C0C0C0]"
                            : position === 3
                              ? "bg-[#CD7F32]/15 text-[#CD7F32]"
                              : "text-muted-foreground"
                      }`}
                    >
                      P{position ?? "—"}
                    </span>
                  </td>
                  <td className="p-3">
                    <span className="font-semibold">{name}</span>
                    {player && (
                      <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-primary">
                        You
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-muted-foreground">{text(result.team)}</td>
                  <td className="p-3 font-mono tabular-nums">
                    {formatTime(result.best_lap ?? result.best_lap_str)}
                    {fastest && (
                      <span className="ml-2 rounded-full bg-violet-500/15 px-2 py-0.5 text-[9px] font-bold text-violet-300">
                        FL
                      </span>
                    )}
                  </td>
                  {showSectors && (
                    <>
                      <td className="p-3 font-mono">{formatTime(result.s1)}</td>
                      <td className="p-3 font-mono">{formatTime(result.s2)}</td>
                      <td className="p-3 font-mono">{formatTime(result.s3)}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!results.length && (
          <p className="p-4 text-sm text-muted-foreground">
            No result data is stored for this session.
          </p>
        )}
      </div>
    </section>
  );
}

function QualifyingResultsTable({
  rows: results,
  title,
  gapMode,
  showSectors,
  highlightName,
}: {
  rows: Row[];
  title: string;
  gapMode: "leader" | "next";
  showSectors: boolean;
  highlightName: string;
}) {
  const sorted = [...results].sort(
    (a, b) => (number(a.position) ?? 999) - (number(b.position) ?? 999),
  );
  const bestLap = (result: Row) =>
    result.best_lap ?? result.best_lap_str ?? result.q3 ?? result.q2 ?? result.q1;
  const lapSeconds = sorted.map((result) => timeSeconds(bestLap(result)));
  const sectorBest = ["s1", "s2", "s3"].map((sector) => {
    const times = sorted
      .map((result) => timeSeconds(result[sector]))
      .filter((time): time is number => time !== null && time > 0);
    return times.length ? Math.min(...times) : null;
  });

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border/70 px-4 py-3 sm:px-5">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-primary">Segment</p>
          <h3 className="mt-1 text-sm font-black uppercase tracking-wide">{title}</h3>
        </div>
        <span className="rounded-full border border-border bg-background/50 px-2.5 py-1 font-mono text-[9px] text-muted-foreground">
          {sorted.length} drivers
        </span>
      </div>
      <div className="overflow-x-auto">
        {sorted.length ? (
          <table
            className={`w-full text-left text-xs ${showSectors ? "min-w-[38rem]" : "min-w-[32rem]"}`}
          >
            <thead className="bg-white/[0.025] text-[9px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="w-12 p-2 text-center">P</th>
                <th className="p-2">Driver</th>
                {showSectors ? (
                  <>
                    <th className="w-20 p-2 text-center">S1</th>
                    <th className="w-20 p-2 text-center">S2</th>
                    <th className="w-20 p-2 text-center">S3</th>
                  </>
                ) : (
                  <th className="w-28 p-2 text-center">Best lap</th>
                )}
                <th className="w-24 p-2 text-center">Gap · {gapMode}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((result, index) => {
                const name = text(result.name, "Driver");
                const isPlayer = name.trim().toLowerCase() === highlightName.trim().toLowerCase();
                const pos = number(result.position);
                const currentLap = lapSeconds[index];
                const targetLap = gapMode === "leader" ? lapSeconds[0] : lapSeconds[index - 1];
                const gap =
                  index === 0
                    ? "LEADER"
                    : currentLap !== null &&
                        targetLap !== null &&
                        currentLap > 0 &&
                        targetLap > 0 &&
                        currentLap >= targetLap
                      ? `+${(currentLap - targetLap).toFixed(3)}`
                      : "—";
                return (
                  <tr
                    key={`${name}-${index}`}
                    className={`border-t border-border/60 transition-colors hover:bg-white/[0.03] ${
                      isPlayer ? "bg-primary/10" : ""
                    }`}
                  >
                    <td className="p-2 text-center">
                      <span
                        className={`inline-flex min-w-8 justify-center rounded px-1.5 py-1 font-mono font-black ${
                          pos === 1
                            ? "bg-[#FFD700]/15 text-[#FFD700]"
                            : pos === 2
                              ? "bg-[#C0C0C0]/15 text-[#C0C0C0]"
                              : pos === 3
                                ? "bg-[#CD7F32]/15 text-[#CD7F32]"
                                : "text-muted-foreground"
                        }`}
                      >
                        {pos ?? "—"}
                      </span>
                    </td>
                    <td
                      className="p-2"
                      style={{ borderLeft: `3px solid ${teamColor(text(result.team, ""))}` }}
                    >
                      <span className="block truncate font-bold">{name}</span>
                      <span className="block truncate text-[9px] text-muted-foreground">
                        {text(result.team, "Unassigned")}
                      </span>
                    </td>
                    {showSectors ? (
                      ["s1", "s2", "s3"].map((sector, sectorIndex) => {
                        const value = timeSeconds(result[sector]);
                        const isBest =
                          value !== null &&
                          sectorBest[sectorIndex] !== null &&
                          Math.abs(value - sectorBest[sectorIndex]!) < 0.0005;
                        return (
                          <td
                            key={sector}
                            className={`p-2 text-center font-mono tabular-nums ${
                              isBest ? "font-bold text-violet-300" : "text-foreground"
                            }`}
                          >
                            {formatTime(result[sector])}
                          </td>
                        );
                      })
                    ) : (
                      <td className="p-2 text-center font-mono font-bold tabular-nums">
                        {formatTime(bestLap(result))}
                      </td>
                    )}
                    <td className="p-2 text-center font-mono text-[10px] tabular-nums text-muted-foreground">
                      {gap}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            No result data is stored for this segment.
          </p>
        )}
      </div>
    </section>
  );
}

function StoryStat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-background/45 px-3 py-2.5">
      <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums">{value}</p>
      {detail && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{detail}</p>}
    </div>
  );
}

function LapTable({
  laps,
  fuelSelection,
}: {
  laps: Row[];
  fuelSelection?: {
    selected: number[];
    allLaps: number[];
    consumedByLap: Map<number, number | null>;
    onToggleLap: (lap: number, selected: boolean) => void;
    onToggleAll: (selected: boolean) => void;
  };
}) {
  const selected = new Set(fuelSelection?.selected ?? []);
  return (
    <div className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-card">
      <table
        className={`w-full text-left text-xs ${fuelSelection ? "min-w-[72rem]" : "min-w-[52rem]"}`}
      >
        <thead className="sticky top-0 z-10 bg-muted text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr>
            {fuelSelection && (
              <th className="p-3 text-center">
                <input
                  type="checkbox"
                  aria-label="Select all practice laps"
                  checked={
                    fuelSelection.allLaps.length > 0 &&
                    fuelSelection.allLaps.every((lap) => selected.has(lap))
                  }
                  onChange={(event) => fuelSelection.onToggleAll(event.currentTarget.checked)}
                />
              </th>
            )}
            <th className="p-3">Lap</th>
            <th className="p-3">Status</th>
            <th className="p-3">Lap time</th>
            <th className="p-3">S1</th>
            <th className="p-3">S2</th>
            <th className="p-3">S3</th>
            <th className="p-3">Compound</th>
            {fuelSelection && (
              <>
                <th className="p-3 text-right">Fuel (kg)</th>
                <th className="p-3 text-right">Fuel used</th>
              </>
            )}
            <th className="p-3">Wear</th>
          </tr>
        </thead>
        <tbody>
          {laps.map((lap, index) => {
            const lapNumber = number(lap.lap);
            const wear = isRow(lap.tyre_wear)
              ? Object.values(lap.tyre_wear)
                  .map(number)
                  .filter((value): value is number => value !== null)
              : [];
            const averageWear = wear.length
              ? wear.reduce((sum, value) => sum + value, 0) / wear.length
              : null;
            return (
              <tr
                key={`${text(lap.lap, String(index))}-${index}`}
                className={`border-t border-border/70 transition-colors hover:bg-white/[0.03] ${
                  lapNumber !== null && selected.has(lapNumber) ? "bg-primary/10" : ""
                }`}
              >
                {fuelSelection && (
                  <td className="p-3 text-center">
                    {lapNumber !== null && (
                      <input
                        type="checkbox"
                        aria-label={`Select lap ${lapNumber} for fuel calculation`}
                        checked={selected.has(lapNumber)}
                        onChange={(event) =>
                          fuelSelection.onToggleLap(lapNumber, event.currentTarget.checked)
                        }
                      />
                    )}
                  </td>
                )}
                <td className="p-3 font-mono">L{number(lap.lap) ?? "—"}</td>
                <td className="p-3">
                  <span
                    className={`rounded px-1.5 py-1 text-[9px] font-bold ${
                      Number(lap.pit_status) === 1
                        ? "bg-amber-400/10 text-amber-300"
                        : Number(lap.sc_status) > 0
                          ? "bg-sky-400/10 text-sky-300"
                          : "text-muted-foreground"
                    }`}
                  >
                    {Number(lap.pit_status) === 1
                      ? "PIT"
                      : Number(lap.sc_status) === 1
                        ? "SC"
                        : Number(lap.sc_status) === 2
                          ? "VSC"
                          : Number(lap.sc_status) === 3
                            ? "RED"
                            : "GREEN"}
                  </span>
                </td>
                <td className="p-3 font-mono font-semibold tabular-nums">
                  {formatTime(lap.lap_time)}
                </td>
                <td className="p-3 font-mono">{formatTime(lap.s1)}</td>
                <td className="p-3 font-mono">{formatTime(lap.s2)}</td>
                <td className="p-3 font-mono">{formatTime(lap.s3)}</td>
                <td className="p-3">
                  <span className="rounded-full border border-border bg-background/60 px-2 py-1 text-[9px] font-bold uppercase">
                    {text(lap.current_tyre_compound)}
                  </span>
                </td>
                {fuelSelection && (
                  <>
                    <td className="p-3 text-right font-mono tabular-nums">
                      {number(lap.fuel_kg)?.toFixed(2) ?? "—"}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums text-primary">
                      {lapNumber === null || fuelSelection.consumedByLap.get(lapNumber) == null
                        ? "—"
                        : fuelSelection.consumedByLap.get(lapNumber)?.toFixed(3)}
                    </td>
                  </>
                )}
                <td className="p-3 font-mono">
                  {averageWear === null ? "—" : `${averageWear.toFixed(1)}%`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!laps.length && (
        <p className="p-4 text-sm text-muted-foreground">
          No lap-by-lap telemetry is stored for this session.
        </p>
      )}
    </div>
  );
}
