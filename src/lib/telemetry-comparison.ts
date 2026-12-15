import { driverMatches } from "./driver-identity";

export type TelemetryLap = {
  lap: number;
  lap_time?: string;
  ms?: number;
  s1?: string;
  s2?: string;
  s3?: string;
  pit_status?: number | string;
  sc_status?: number | string;
  in_lap?: boolean;
  out_lap?: boolean;
  is_valid?: boolean;
  invalid?: boolean;
  current_tyre_compound?: string;
  fuel_kg?: number | null;
  tyre_wear?: Record<string, number | null | undefined>;
  ers_deployed_j?: number | null;
  ers_remaining_j?: number | null;
};

export type ComparisonDriver = {
  name: string;
  team?: string;
  position?: number | string | null;
  grid_position?: number | string | null;
  car_number?: number | string | null;
  lap_history: TelemetryLap[];
};

type RaceStoryEntry = {
  name?: string;
  team?: string;
  position?: number | string | null;
  car_number?: number | string | null;
  number?: number | string | null;
};

export type ComparisonSession = {
  id: string;
  driver_name: string;
  category: string;
  session_type?: string;
  track_name: string;
  starting_position?: number | string | null;
  finishing_position?: number | string | null;
  lap_history?: TelemetryLap[];
  other_driver_lap_histories?: ComparisonDriver[];
  race_story?: {
    player_name?: string;
    player_team?: string;
    classification?: RaceStoryEntry[];
    starting_grid?: RaceStoryEntry[];
    driver_lap_times?: {
      name: string;
      team?: string;
      car_number?: number | string | null;
      laps: {
        lap?: number;
        ms: number;
        s1?: number;
        s2?: number;
        s3?: number;
        valid?: boolean;
      }[];
    }[];
  };
};

export function seconds(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+(?::\d+)?(?:\.\d+)?$/.test(value.trim())) return null;
  const parts = value.trim().split(":").map(Number);
  const n = parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0];
  return Number.isFinite(n) && n > 0 ? n : null;
}

function findDriverEntry(entries: RaceStoryEntry[] | undefined, name: string) {
  return entries?.find((entry) => entry.name && driverMatches(entry.name, name));
}

function carNumberOf(entry: RaceStoryEntry | ComparisonDriver | undefined) {
  if (!entry) return undefined;
  return entry.car_number ?? ("number" in entry ? entry.number : undefined);
}

function sectorFromMilliseconds(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? (value / 1000).toFixed(3)
    : undefined;
}

export function comparisonDrivers(session: ComparisonSession): ComparisonDriver[] {
  const story = session.race_story;
  const playerName = story?.player_name || session.driver_name;
  const playerClassification = findDriverEntry(story?.classification, playerName);
  const playerGrid = findDriverEntry(story?.starting_grid, playerName);
  const detailed: ComparisonDriver[] = [
    {
      name: playerName,
      team: story?.player_team || playerClassification?.team || undefined,
      position: playerClassification?.position ?? session.finishing_position,
      grid_position: playerGrid?.position ?? session.starting_position,
      car_number: carNumberOf(playerClassification),
      lap_history: session.lap_history ?? [],
    },
    ...(session.other_driver_lap_histories ?? []).map((driver) => {
      const classification = findDriverEntry(story?.classification, driver.name);
      const grid = findDriverEntry(story?.starting_grid, driver.name);
      return {
        ...driver,
        position: driver.position ?? classification?.position,
        grid_position: grid?.position,
        car_number: driver.car_number ?? carNumberOf(classification),
      };
    }),
  ];

  for (const entry of story?.driver_lap_times ?? []) {
    const existing = detailed.find((driver) => driverMatches(driver.name, entry.name));
    if (existing?.lap_history.length) continue;
    const laps = entry.laps.map((lap, index) => ({
      lap: lap.lap ?? index + 1,
      ms: lap.ms,
      s1: sectorFromMilliseconds(lap.s1),
      s2: sectorFromMilliseconds(lap.s2),
      s3: sectorFromMilliseconds(lap.s3),
      is_valid: lap.valid,
    }));
    const classification = findDriverEntry(story?.classification, entry.name);
    const grid = findDriverEntry(story?.starting_grid, entry.name);
    if (existing) {
      existing.lap_history = laps;
      existing.team ||= entry.team || classification?.team;
      existing.position ??= classification?.position;
      existing.grid_position ??= grid?.position;
      existing.car_number ??= entry.car_number ?? carNumberOf(classification);
    } else {
      detailed.push({
        name: entry.name,
        team: entry.team || classification?.team,
        position: classification?.position,
        grid_position: grid?.position,
        car_number: entry.car_number ?? carNumberOf(classification),
        lap_history: laps,
      });
    }
  }
  return detailed.filter((driver) => driver.lap_history.length > 0);
}

export type Metric =
  | "lap_time"
  | "delta"
  | "s1"
  | "s2"
  | "s3"
  | "fuel_kg"
  | "ers_deployed_j"
  | "ers_remaining_j"
  | `tyre_wear.${string}`;

export function metricValue(lap: TelemetryLap | undefined, metric: Metric): number | null {
  if (!lap) return null;
  if (metric === "lap_time" || metric === "delta") {
    const time = seconds(lap.lap_time);
    if (time !== null) return time;
    const milliseconds = Number(lap.ms);
    return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds / 1000 : null;
  }
  if (metric === "s1" || metric === "s2" || metric === "s3") return seconds(lap[metric]);
  const raw =
    metric === "fuel_kg"
      ? lap.fuel_kg
      : metric === "ers_deployed_j" || metric === "ers_remaining_j"
        ? lap[metric]
        : lap.tyre_wear?.[metric.slice("tyre_wear.".length)];
  if (raw == null) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return metric === "ers_deployed_j" || metric === "ers_remaining_j" ? value / 1_000_000 : value;
}

function formatLapTime(value: number): string {
  const totalMs = Math.round(value * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const wholeSeconds = Math.floor(totalMs / 1000) % 60;
  const milliseconds = totalMs % 1000;
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}:${String(milliseconds).padStart(3, "0")}`;
}

export function formatComparisonValue(value: number | null, metric: Metric): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (metric === "lap_time" || metric === "delta") return formatLapTime(value);
  if (metric === "s1" || metric === "s2" || metric === "s3") return `${value.toFixed(3)} s`;
  if (metric === "fuel_kg") return `${value.toFixed(2)} kg`;
  if (metric === "ers_deployed_j" || metric === "ers_remaining_j") return `${value.toFixed(2)} MJ`;
  if (metric.startsWith("tyre_wear.")) return `${value.toFixed(2)}%`;
  return value.toFixed(2);
}

export function formatComparisonDelta(value: number | null, metric: Metric): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  const amount = Math.abs(value);
  if (
    metric === "lap_time" ||
    metric === "delta" ||
    metric === "s1" ||
    metric === "s2" ||
    metric === "s3"
  ) {
    return `${sign}${amount.toFixed(3)} s`;
  }
  if (metric === "fuel_kg") return `${sign}${amount.toFixed(2)} kg`;
  if (metric === "ers_deployed_j" || metric === "ers_remaining_j")
    return `${sign}${amount.toFixed(2)} MJ`;
  if (metric.startsWith("tyre_wear.")) return `${sign}${amount.toFixed(2)}%`;
  return `${sign}${amount.toFixed(2)}`;
}

export function formatComparisonChartValue(value: number | null, metric: Metric): string {
  return metric === "delta"
    ? formatComparisonDelta(value, "lap_time")
    : formatComparisonValue(value, metric);
}

function statusIsActive(value: number | string | undefined, kind: "pit" | "neutralization") {
  if (value == null || value === "") return false;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric > 0;
  const text = String(value).toUpperCase();
  return kind === "pit" ? /PIT|LANE|IN_LAP|OUT_LAP/.test(text) : /SC|SAFETY|VSC|RED/.test(text);
}

export function neutralizationLabel(value: number | string | undefined) {
  if (value == null || value === "") return null;
  const number = Number(value);
  if (number === 1) return "SC";
  if (number === 2) return "VSC";
  if (number === 3) return "Red flag";
  return Number.isFinite(number) ? null : String(value);
}

function isUncleanLap(lap: TelemetryLap | undefined, previous: TelemetryLap | undefined) {
  return Boolean(
    (lap &&
      (lap.is_valid === false ||
        lap.invalid ||
        lap.in_lap ||
        lap.out_lap ||
        statusIsActive(lap.pit_status, "pit") ||
        statusIsActive(lap.sc_status, "neutralization"))) ||
    statusIsActive(previous?.pit_status, "pit"),
  );
}

export type ComparisonLapRow = {
  lap: number;
  player: number | null;
  rival: number | null;
  delta: number | null;
  excluded: boolean;
  dirty: boolean;
  playerPit: boolean;
  rivalPit: boolean;
  playerNeutralization: string | null;
  rivalNeutralization: string | null;
  playerLap?: TelemetryLap;
  rivalLap?: TelemetryLap;
};

export function compareLaps(
  player: ComparisonDriver,
  rival: ComparisonDriver,
  metric: Metric,
  cleanOnly: boolean,
): ComparisonLapRow[] {
  const playerLaps = new Map(player.lap_history.map((lap) => [Number(lap.lap), lap]));
  const rivalLaps = new Map(rival.lap_history.map((lap) => [Number(lap.lap), lap]));
  const lapNumbers = [...new Set([...playerLaps.keys(), ...rivalLaps.keys()])]
    .filter((lap) => lap > 0)
    .sort((a, b) => a - b);
  return lapNumbers.map((lap) => {
    const playerLap = playerLaps.get(lap);
    const rivalLap = rivalLaps.get(lap);
    const dirty =
      isUncleanLap(playerLap, playerLaps.get(lap - 1)) ||
      isUncleanLap(rivalLap, rivalLaps.get(lap - 1));
    const excluded = cleanOnly && dirty;
    const playerValue = excluded ? null : metricValue(playerLap, metric);
    const rivalValue = excluded ? null : metricValue(rivalLap, metric);
    return {
      lap,
      player: playerValue,
      rival: rivalValue,
      delta: playerValue != null && rivalValue != null ? playerValue - rivalValue : null,
      excluded,
      dirty,
      playerPit: statusIsActive(playerLap?.pit_status, "pit"),
      rivalPit: statusIsActive(rivalLap?.pit_status, "pit"),
      playerNeutralization: neutralizationLabel(playerLap?.sc_status),
      rivalNeutralization: neutralizationLabel(rivalLap?.sc_status),
      playerLap,
      rivalLap,
    };
  });
}

export function comparisonSummary(rows: ComparisonLapRow[]) {
  const paired = rows.filter((row) => row.delta != null);
  const playerBest = rows
    .map((row) => row.player)
    .filter((value): value is number => value != null)
    .reduce<number | null>((best, value) => (best == null ? value : Math.min(best, value)), null);
  const rivalBest = rows
    .map((row) => row.rival)
    .filter((value): value is number => value != null)
    .reduce<number | null>((best, value) => (best == null ? value : Math.min(best, value)), null);
  const averageDelta = paired.length
    ? paired.reduce((sum, row) => sum + (row.delta ?? 0), 0) / paired.length
    : null;
  return {
    pairedLaps: paired.length,
    fasterLaps: paired.filter((row) => row.delta! < 0).length,
    slowerLaps: paired.filter((row) => row.delta! > 0).length,
    averageDelta,
    bestLapGap: playerBest != null && rivalBest != null ? playerBest - rivalBest : null,
  };
}

export function compoundSequence(driver: ComparisonDriver): string[] {
  const sequence: string[] = [];
  let previous = "";
  for (const lap of [...driver.lap_history].sort((a, b) => a.lap - b.lap)) {
    const compound = String(lap.current_tyre_compound ?? "").trim();
    if (compound && compound !== previous) sequence.push(compound);
    previous = compound;
  }
  return sequence;
}
