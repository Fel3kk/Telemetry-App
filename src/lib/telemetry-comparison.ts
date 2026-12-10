import { driverMatches } from "./driver-identity";

export type TelemetryLap = {
  lap: number; lap_time?: string; ms?: number; s1?: string; s2?: string; s3?: string;
  pit_status?: number; sc_status?: number; current_tyre_compound?: string;
  fuel_kg?: number; tyre_wear?: Record<string, number>;
};
export type ComparisonDriver = { name: string; team?: string; lap_history: TelemetryLap[] };
export type ComparisonSession = {
  id: string; driver_name: string; category: string; session_type?: string; track_name: string;
  lap_history?: TelemetryLap[]; other_driver_lap_histories?: ComparisonDriver[];
  race_story?: { player_name?: string; driver_lap_times?: { name: string; team?: string; laps: { lap?: number; ms: number }[] }[] };
};

export function seconds(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+(?::\d+)?(?:\.\d+)?$/.test(value.trim())) return null;
  const parts = value.trim().split(":").map(Number);
  const n = parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0];
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function comparisonDrivers(session: ComparisonSession): ComparisonDriver[] {
  const player = session.race_story?.player_name || session.driver_name;
  const detailed = [{ name: player, lap_history: session.lap_history ?? [] }, ...(session.other_driver_lap_histories ?? []).map((driver) => ({ ...driver }))];
  for (const entry of session.race_story?.driver_lap_times ?? []) {
    const existing = detailed.find((d) => driverMatches(d.name, entry.name));
    if (existing?.lap_history.length) continue;
    const laps = entry.laps.map((l, i) => ({ lap: l.lap ?? i + 1, ms: l.ms }));
    if (existing) existing.lap_history = laps;
    else detailed.push({ name: entry.name, lap_history: laps });
  }
  return detailed.filter((d) => d.lap_history.length > 0);
}

export type Metric = "lap_time" | "delta" | "s1" | "s2" | "s3" | "fuel_kg" | `tyre_wear.${string}`;
export const COMPARISON_METRICS: { key: Metric; label: string; unit: string }[] = [
  { key: "lap_time", label: "Lap time", unit: "m:ss.mmm" }, { key: "delta", label: "Lap delta · you − rival", unit: "s" },
  ...["s1", "s2", "s3"].map((key) => ({ key: key as Metric, label: `Sector ${key.slice(1)}`, unit: "s" })),
  { key: "fuel_kg", label: "Fuel", unit: "kg" },
  ...["FL", "FR", "RL", "RR"].map((corner) => ({ key: `tyre_wear.${corner}` as Metric, label: `${corner} tyre wear`, unit: "%" })),
];
export function metricValue(lap: TelemetryLap | undefined, metric: Metric): number | null {
  if (!lap) return null;
  if (metric === "lap_time" || metric === "delta") return seconds(lap.lap_time) ?? (Number(lap.ms) > 0 ? Number(lap.ms) / 1000 : null);
  if (metric === "s1" || metric === "s2" || metric === "s3") return seconds(lap[metric]);
  const raw = metric === "fuel_kg"
    ? lap.fuel_kg
    : lap.tyre_wear?.[metric.slice("tyre_wear.".length)];
  if (raw == null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function formatLapTime(seconds: number): string {
  const totalMs = Math.round(seconds * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const wholeSeconds = Math.floor(totalMs / 1000) % 60;
  const milliseconds = totalMs % 1000;
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`;
}

export function formatComparisonValue(value: number | null, metric: Metric): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (metric === "lap_time" || metric === "delta") return formatLapTime(value);
  if (metric === "s1" || metric === "s2" || metric === "s3") return `${value.toFixed(3)} s`;
  if (metric === "fuel_kg") return `${value.toFixed(2)} kg`;
  if (metric.startsWith("tyre_wear.")) return `${value.toFixed(2)}%`;
  return value.toFixed(2);
}

export function formatComparisonDelta(value: number | null, metric: Metric): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  const amount = Math.abs(value);
  if (metric === "lap_time" || metric === "delta" || metric === "s1" || metric === "s2" || metric === "s3") {
    return `${sign}${amount.toFixed(3)} s`;
  }
  if (metric === "fuel_kg") return `${sign}${amount.toFixed(2)} kg`;
  if (metric.startsWith("tyre_wear.")) return `${sign}${amount.toFixed(2)}%`;
  return `${sign}${amount.toFixed(2)}`;
}

export function formatComparisonChartValue(value: number | null, metric: Metric): string {
  return metric === "delta"
    ? formatComparisonDelta(value, "lap_time")
    : formatComparisonValue(value, metric);
}

export function compareLaps(player: ComparisonDriver, rival: ComparisonDriver, metric: Metric, cleanOnly: boolean) {
  const a = new Map(player.lap_history.map((l) => [Number(l.lap), l]));
  const b = new Map(rival.lap_history.map((l) => [Number(l.lap), l]));
  return [...new Set([...a.keys(), ...b.keys()])].filter((lap) => lap > 0).sort((x, y) => x - y).map((lap) => {
    const you = a.get(lap), other = b.get(lap);
    const excluded = cleanOnly && [you, other].some((l) => l && (Number(l.pit_status) > 0 || Number(l.sc_status) > 0));
    const playerValue = excluded ? null : metricValue(you, metric);
    const rivalValue = excluded ? null : metricValue(other, metric);
    return { lap, player: playerValue, rival: rivalValue, delta: playerValue != null && rivalValue != null ? playerValue - rivalValue : null, excluded, playerPit: Number(you?.pit_status) > 0, rivalPit: Number(other?.pit_status) > 0 };
  });
}