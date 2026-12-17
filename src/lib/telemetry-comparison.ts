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
  lap_history: TelemetryLap[];
};

type RaceStoryEntry = {
  name?: string;
  team?: string;
  position?: number | string | null;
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
  return Array.isArray(entries)
    ? entries.find(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          typeof entry.name === "string" &&
          driverMatches(entry.name, name),
      )
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTelemetryLap(value: unknown): value is TelemetryLap {
  return isRecord(value) && typeof value.lap === "number" && Number.isFinite(value.lap);
}

function telemetryLaps(value: unknown): TelemetryLap[] {
  return Array.isArray(value) ? value.filter(isTelemetryLap) : [];
}

function isComparisonDriver(value: unknown): value is ComparisonDriver {
  return isRecord(value) && typeof value.name === "string";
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
  const otherDrivers = Array.isArray(session.other_driver_lap_histories)
    ? session.other_driver_lap_histories.filter(isComparisonDriver)
    : [];
  const detailed: ComparisonDriver[] = [
    {
      name: playerName,
      team: story?.player_team || playerClassification?.team || undefined,
      position: playerClassification?.position ?? session.finishing_position,
      grid_position: playerGrid?.position ?? session.starting_position,
      lap_history: telemetryLaps(session.lap_history),
    },
    ...otherDrivers.map((driver) => {
      const classification = findDriverEntry(story?.classification, driver.name);
      const grid = findDriverEntry(story?.starting_grid, driver.name);
      return {
        ...driver,
        lap_history: telemetryLaps(driver.lap_history),
        position: driver.position ?? classification?.position,
        grid_position: grid?.position,
      };
    }),
  ];

  const driverLapTimes = Array.isArray(story?.driver_lap_times)
    ? story.driver_lap_times.filter(
        (entry): entry is NonNullable<typeof entry> =>
          isRecord(entry) && typeof entry.name === "string",
      )
    : [];
  for (const entry of driverLapTimes) {
    const existing = detailed.find((driver) => driverMatches(driver.name, entry.name));
    if (existing?.lap_history.length) continue;
    const laps = (Array.isArray(entry.laps) ? entry.laps.filter(isRecord) : []).map(
      (lap, index) => ({
        lap:
          typeof lap.lap === "number" && Number.isFinite(lap.lap) && lap.lap > 0
            ? lap.lap
            : index + 1,
        ms: typeof lap.ms === "number" ? lap.ms : undefined,
        s1: sectorFromMilliseconds(typeof lap.s1 === "number" ? lap.s1 : undefined),
        s2: sectorFromMilliseconds(typeof lap.s2 === "number" ? lap.s2 : undefined),
        s3: sectorFromMilliseconds(typeof lap.s3 === "number" ? lap.s3 : undefined),
        is_valid: typeof lap.valid === "boolean" ? lap.valid : undefined,
      }),
    );
    const classification = findDriverEntry(story?.classification, entry.name);
    const grid = findDriverEntry(story?.starting_grid, entry.name);
    if (existing) {
      existing.lap_history = laps;
      existing.team ||= entry.team || classification?.team;
      existing.position ??= classification?.position;
      existing.grid_position ??= grid?.position;
    } else {
      detailed.push({
        name: entry.name,
        team: entry.team || classification?.team,
        position: classification?.position,
        grid_position: grid?.position,
        lap_history: laps,
      });
    }
  }
  return detailed.flatMap((driver) => {
    const lap_history = telemetryLaps(driver?.lap_history);
    return lap_history.length ? [{ ...driver, lap_history }] : [];
  });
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

export type NeutralizationType = "SC" | "VSC" | "Red flag";

export function neutralizationType(value: string | null | undefined): NeutralizationType | null {
  const status = String(value ?? "")
    .trim()
    .toUpperCase();
  if (!status) return null;
  if (status.includes("RED")) return "Red flag";
  if (status.includes("VSC") || status.includes("VIRTUAL")) return "VSC";
  if (status.includes("SAFETY") || /(^|[^A-Z])SC([^A-Z]|$)/.test(status)) return "SC";
  return null;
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

export function neutralizationOverlays(rows: ComparisonLapRow[]) {
  const lapsByStatus = new Map<NeutralizationType, Set<number>>();
  for (const row of rows) {
    const statuses = new Set<NeutralizationType>();
    for (const value of [row.playerNeutralization, row.rivalNeutralization]) {
      const status = neutralizationType(value);
      if (status) statuses.add(status);
    }
    for (const status of statuses) {
      const laps = lapsByStatus.get(status) ?? new Set<number>();
      laps.add(row.lap);
      lapsByStatus.set(status, laps);
    }
  }

  const ranges = [...lapsByStatus].flatMap(([status, lapSet]) => {
    const laps = [...lapSet].sort((a, b) => a - b);
    if (!laps.length) return [];
    const statusRanges: { startLap: number; endLap: number; status: NeutralizationType }[] = [];
    let startLap = laps[0]!;
    let endLap = startLap;
    for (const lap of laps.slice(1)) {
      if (lap === endLap + 1) {
        endLap = lap;
      } else {
        statusRanges.push({ startLap, endLap, status });
        startLap = lap;
        endLap = lap;
      }
    }
    statusRanges.push({ startLap, endLap, status });
    return statusRanges;
  });

  return ranges.sort((a, b) => a.startLap - b.startLap || a.status.localeCompare(b.status));
}

export function compareLaps(
  player: ComparisonDriver,
  rival: ComparisonDriver,
  metric: Metric,
  cleanOnly: boolean,
): ComparisonLapRow[] {
  const playerLaps = new Map(
    telemetryLaps(player?.lap_history).map((lap) => [Number(lap.lap), lap]),
  );
  const rivalLaps = new Map(telemetryLaps(rival?.lap_history).map((lap) => [Number(lap.lap), lap]));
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

export function comparisonChartDomain(
  rows: ComparisonLapRow[],
  metric: "lap_time" | "delta",
): [number, number] | null {
  const valuesFor = (row: ComparisonLapRow) =>
    (metric === "delta" ? [row.delta] : [row.player, row.rival]).filter(
      (value): value is number => value != null && Number.isFinite(value),
    );
  const cleanValues = rows.filter((row) => !row.dirty).flatMap(valuesFor);
  const values = cleanValues.length ? cleanValues : rows.flatMap(valuesFor);
  if (!values.length) return null;

  let minimum = Math.min(...values);
  let maximum = Math.max(...values);
  if (metric === "delta") {
    minimum = Math.min(0, minimum);
    maximum = Math.max(0, maximum);
  }
  const padding = Math.max((maximum - minimum) * 0.1, metric === "delta" ? 0.01 : 0.25);
  return [minimum - padding, maximum + padding];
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
  for (const lap of telemetryLaps(driver?.lap_history).sort((a, b) => a.lap - b.lap)) {
    const compound = String(lap.current_tyre_compound ?? "").trim();
    if (compound && compound !== previous) sequence.push(compound);
    previous = compound;
  }
  return sequence;
}
