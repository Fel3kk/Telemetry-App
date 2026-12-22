import { canonicalTeam, driverMatches } from "./driver-identity";

type SeasonEntry = {
  name?: string;
  driver_name?: string;
  team?: string;
  position?: number | string | null;
  grid_position?: number | string | null;
  starting_position?: number | string | null;
  grid?: number | string | null;
  points?: number | string | null;
  status?: string;
  is_dnf?: boolean;
  is_player?: boolean;
  best_lap?: string;
  best_lap_time?: string;
  best_lap_str?: string;
  best_lap_ms?: number | string;
};

export type SeasonAiSession = {
  season: number;
  track_name: string;
  category: string;
  session_type?: string | null;
  driver_name?: string;
  starting_position?: number | string | null;
  finishing_position?: number | string | null;
  session_date?: string | null;
  race_story?: {
    player_name?: string;
    player_team?: string;
    classification?: SeasonEntry[];
    starting_grid?: SeasonEntry[];
  } | null;
  results?: SeasonEntry[];
  lap_history?: SeasonLap[];
  other_driver_lap_histories?: { name: string; team?: string; lap_history?: SeasonLap[] }[];
};

type SeasonLap = {
  lap?: number | string;
  lap_time?: string;
  ms?: number;
  pit_status?: number | string;
  sc_status?: number | string;
  in_lap?: boolean;
  out_lap?: boolean;
  is_valid?: boolean;
  invalid?: boolean;
};

const GRAND_PRIX_POINTS = [0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const SPRINT_POINTS = [0, 8, 7, 6, 5, 4, 3, 2, 1];

function entriesOf(session: SeasonAiSession): SeasonEntry[] {
  const entries = session.race_story?.classification;
  return Array.isArray(entries) && entries.length
    ? entries
    : Array.isArray(session.results)
      ? session.results
      : [];
}

function entryName(entry: SeasonEntry) {
  return String(entry.name || entry.driver_name || "").trim();
}

function position(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function lapSeconds(value: unknown): number | null {
  const text = String(value ?? "").trim();
  const parsed = text.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (parsed) {
    const seconds = Number(parsed[1] || 0) * 60 + Number(parsed[2]);
    return seconds > 0 ? seconds : null;
  }
  const milliseconds = Number(value);
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds / 1000 : null;
}

function bestLapSeconds(entry: SeasonEntry) {
  const formatted = lapSeconds(entry.best_lap || entry.best_lap_time || entry.best_lap_str);
  if (formatted != null) return formatted;
  const milliseconds = Number(entry.best_lap_ms);
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds / 1000 : null;
}

function isDnf(entry: SeasonEntry) {
  const status = String(entry.status || "").toUpperCase();
  return entry.is_dnf === true || /DNF|RETIRED|DISQUALIFIED|DID NOT START/.test(status);
}

function raceKind(session: SeasonAiSession): "Race" | "Sprint" | null {
  const category = `${session.category} ${session.session_type || ""}`.toLowerCase();
  if (/shootout|qualifying/.test(category)) return null;
  if (/sprint/.test(category)) return "Sprint";
  return /\brace\b/.test(category) ? "Race" : null;
}

function pointsFor(entry: SeasonEntry, kind: "Race" | "Sprint", finish: number | null) {
  const storedPoints = Number(entry.points);
  if (Number.isFinite(storedPoints) && storedPoints > 0) {
    return storedPoints;
  }
  if (isDnf(entry) || finish == null) return 0;
  return (kind === "Sprint" ? SPRINT_POINTS : GRAND_PRIX_POINTS)[finish] ?? 0;
}

function playerEntry(session: SeasonAiSession, entries: SeasonEntry[]) {
  const explicitlyMarked = entries.find((entry) => entry.is_player);
  if (explicitlyMarked) return explicitlyMarked;
  const name = session.race_story?.player_name || session.driver_name || "";
  return entries.find((entry) => driverMatches(entryName(entry), name));
}

function dateOf(session: SeasonAiSession) {
  return String(session.session_date || "");
}

function lapTime(lap: SeasonLap) {
  const parsed = lapSeconds(lap.lap_time);
  if (parsed != null) return parsed;
  return Number.isFinite(lap.ms) && Number(lap.ms) > 0 ? Number(lap.ms) / 1000 : null;
}

function isCleanLap(lap: SeasonLap) {
  const isFlagged = (value: unknown) => {
    const text = String(value ?? "").trim();
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric > 0 : /SAFETY|VSC|RED|\bSC\b|PIT/i.test(text);
  };
  return (
    Number(lap.lap) > 1 &&
    !lap.invalid &&
    lap.is_valid !== false &&
    !lap.in_lap &&
    !lap.out_lap &&
    !isFlagged(lap.pit_status) &&
    !isFlagged(lap.sc_status) &&
    lapTime(lap) != null
  );
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function summarizeSeasonAiContext(sessions: SeasonAiSession[]) {
  const progress: {
    track: string;
    category: string;
    position: number | null;
    grid: number | null;
    points: number;
    cumulative_points: number;
  }[] = [];
  const raceClassifications: {
    track: string;
    date: string;
    category: string;
    classification: {
      driver: string;
      team: string;
      position: number | null;
      grid: number | null;
      points: number;
      status: string | null;
    }[];
  }[] = [];
  const dnfs = new Map<string, { count: number; tracks: string[] }>();
  const constructorPoints = new Map<string, number>();
  const doublePodiums: {
    track: string;
    date: string;
    category: string;
    team: string;
    drivers: string[];
  }[] = [];
  const gridGains: {
    track: string;
    driver: string;
    grid: number;
    finish: number;
    gained: number;
  }[] = [];
  const teammateQualifying: {
    track: string;
    player: string;
    teammate: string;
    player_position: number | null;
    teammate_position: number | null;
    delta_seconds: number;
  }[] = [];
  const racePaceComparisons: {
    track: string;
    player: string;
    teammate: string;
    comparable_laps: number;
    player_minus_teammate_median_seconds: number;
  }[] = [];
  let playerPoints = 0;

  const ordered = [...sessions].sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  const lastFourRaces = new Set(ordered.filter((session) => raceKind(session) !== null).slice(-4));
  for (const session of ordered) {
    const entries = entriesOf(session);
    const player = playerEntry(session, entries);
    const kind = raceKind(session);
    const category = String(session.category || session.session_type || "Session");

    if (
      /qualifying|shootout/i.test(`${session.category} ${session.session_type || ""}`) &&
      player
    ) {
      const team = canonicalTeam(player.team || session.race_story?.player_team || "");
      const playerTime = bestLapSeconds(player);
      if (team && playerTime != null) {
        const teammate = entries.find(
          (entry) =>
            entry !== player && canonicalTeam(entry.team) === team && bestLapSeconds(entry) != null,
        );
        if (teammate) {
          const teammateTime = bestLapSeconds(teammate);
          if (teammateTime != null) {
            teammateQualifying.push({
              track: session.track_name,
              player: entryName(player),
              teammate: entryName(teammate),
              player_position: position(player.position),
              teammate_position: position(teammate.position),
              delta_seconds: Math.round((playerTime - teammateTime) * 1000) / 1000,
            });
          }
        }
      }
    }

    if (!kind) continue;

    const podiumTeams = new Map<string, string[]>();
    const classification = [];
    for (const entry of entries) {
      const name = entryName(entry);
      if (!name) continue;
      const finish = position(entry.position);
      const team = canonicalTeam(entry.team);
      const earned = pointsFor(entry, kind, finish);
      if (team && earned > 0) {
        constructorPoints.set(team, (constructorPoints.get(team) || 0) + earned);
      }
      if (isDnf(entry)) {
        const current = dnfs.get(name) || { count: 0, tracks: [] };
        current.count += 1;
        current.tracks.push(session.track_name);
        dnfs.set(name, current);
      }
      if (finish != null && finish <= 3 && team) {
        const drivers = podiumTeams.get(team) || [];
        drivers.push(name);
        podiumTeams.set(team, drivers);
      }

      const gridRow = session.race_story?.starting_grid?.find((row) =>
        driverMatches(entryName(row), name),
      );
      const start = position(
        gridRow?.position ??
          entry.grid_position ??
          entry.starting_position ??
          entry.grid ??
          (player === entry ? session.starting_position : null),
      );
      classification.push({
        driver: name,
        team,
        position: finish,
        grid: start,
        points: earned,
        status: entry.status || (entry.is_dnf ? "DNF" : null),
      });
      if (finish != null && start != null && start > finish) {
        gridGains.push({
          track: session.track_name,
          driver: name,
          grid: start,
          finish,
          gained: start - finish,
        });
      }
    }

    for (const [team, drivers] of podiumTeams) {
      if (drivers.length > 1)
        doublePodiums.push({
          track: session.track_name,
          date: dateOf(session),
          category,
          team,
          drivers,
        });
    }
    raceClassifications.push({
      track: session.track_name,
      date: dateOf(session),
      category,
      classification,
    });

    if (player) {
      const finish = position(player.position ?? session.finishing_position);
      const grid =
        position(
          session.race_story?.starting_grid?.find((entry) =>
            driverMatches(entryName(entry), entryName(player)),
          )?.position,
        ) ??
        position(
          player.grid_position ??
            player.starting_position ??
            player.grid ??
            session.starting_position,
        );
      const points = pointsFor(player, kind, finish);
      playerPoints += points;
      progress.push({
        track: session.track_name,
        category: kind,
        position: finish,
        grid,
        points,
        cumulative_points: playerPoints,
      });

      if (lastFourRaces.has(session) && Array.isArray(session.lap_history)) {
        const playerLaps = new Map(
          session.lap_history
            .filter(isCleanLap)
            .map((lap) => [Number(lap.lap), lapTime(lap) as number]),
        );
        const team = canonicalTeam(player.team || session.race_story?.player_team || "");
        const playerName = entryName(player);
        for (const rival of session.other_driver_lap_histories || []) {
          if (
            !team ||
            canonicalTeam(rival.team) !== team ||
            driverMatches(rival.name, playerName)
          ) {
            continue;
          }
          const deltas = (rival.lap_history || []).filter(isCleanLap).flatMap((lap) => {
            const own = playerLaps.get(Number(lap.lap));
            const theirs = lapTime(lap);
            return own != null && theirs != null ? [own - theirs] : [];
          });
          if (deltas.length >= 2) {
            racePaceComparisons.push({
            track: session.track_name,
            player: playerName,
            teammate: rival.name,
            comparable_laps: deltas.length,
            player_minus_teammate_median_seconds: Math.round(median(deltas) * 1000) / 1000,
            });
          }
        }
      }
    }
  }

  return {
    season: ordered[0]?.season ?? null,
    session_count: ordered.length,
    player_points_progression: progress,
    race_classifications: raceClassifications,
    double_podiums: doublePodiums,
    driver_dnf_records: [...dnfs.entries()].map(([driver, record]) => ({
      driver,
      count: record.count,
      tracks: record.tracks,
    })),
    biggest_grid_gains: gridGains.sort((a, b) => b.gained - a.gained),
    teammate_qualifying_deltas: teammateQualifying,
    teammate_race_pace_last_four: racePaceComparisons,
    constructor_points: [...constructorPoints.entries()]
      .map(([team, points]) => ({ team, points }))
      .sort((a, b) => b.points - a.points),
  };
}

export function aggregateSeasonAiContext(sessions: SeasonAiSession[]) {
  const sessionsBySeason = new Map<number, SeasonAiSession[]>();
  for (const session of sessions) {
    const seasonSessions = sessionsBySeason.get(session.season) || [];
    seasonSessions.push(session);
    sessionsBySeason.set(session.season, seasonSessions);
  }

  const seasons = [...sessionsBySeason.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, seasonSessions]) => summarizeSeasonAiContext(seasonSessions));
  return { season_count: seasons.length, seasons };
}
