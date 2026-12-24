// Pure race/quali pre-processing for the AI Race Engineer debrief and the
// consistency score. Keeps the prompt small and the numbers deterministic.
import { driverMatches } from "./driver-identity";
import { raceOvertakeEventsFor } from "./telemetry-overtakes";

export type DebriefLap = {
  lap: number;
  pit_status?: number | string;
  sc_status?: number | string;
  lap_time?: string;
  s1?: string;
  s2?: string;
  s3?: string;
  current_tyre_compound?: string;
  fuel_kg?: number;
  tyre_wear?: { FL?: number; FR?: number; RL?: number; RR?: number };
  ers_deployed_j?: number;
  damage?: Record<string, number | boolean>;
  is_valid?: boolean;
  invalid?: boolean;
  out_lap?: boolean;
  in_lap?: boolean;
};

export function lapSeconds(value: unknown): number | null {
  const m = String(value ?? "")
    .trim()
    .match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const s = Number(m[1] || 0) * 60 + Number(m[2]);
  return s > 0 ? s : null;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Reference lap the spread is scaled to, so short and long tracks compare fairly. */
export const REFERENCE_LAP_S = 90;
/** Residual cap: one big mistake costs points but can't erase a whole stint. */
export const RESIDUAL_CAP_S = 1.5;
/**
 * Spread (seconds, scaled to a 90 s lap) that scores 50/100. Calibrated for
 * racing in traffic: 0.7 s of RMS put almost every real race near 50.
 */
export const HALF_SCORE_SPREAD_S = 1.0;
/** A clean lap this far above the stint trend counts as a mistake lap. */
export const MISTAKE_S = 1.0;

/** Score from spread around the stint trend line. 0.2 s ≈ 92, 0.5 s ≈ 74, 1 s = 50, 2 s ≈ 26. */
export function scoreFromSpread(spread: number): number {
  if (!Number.isFinite(spread) || spread < 0) return 0;
  return Math.round((100 / (1 + Math.pow(spread / HALF_SCORE_SPREAD_S, 1.5))) * 10) / 10;
}

function fitPaceTrend(points: { x: number; y: number }[], degree: 1 | 2) {
  const size = degree + 1;
  const center = (points[0].x + points[points.length - 1].x) / 2;
  const scale = Math.max(...points.map((point) => Math.abs(point.x - center)));
  if (!scale) return null;

  const matrix = Array.from({ length: size }, () => Array(size + 1).fill(0));
  for (const point of points) {
    const x = (point.x - center) / scale;
    const terms = Array.from({ length: size }, (_, power) => x ** power);
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        matrix[row][column] += terms[row] * terms[column];
      }
      matrix[row][size] += terms[row] * point.y;
    }
  }

  for (let pivot = 0; pivot < size; pivot++) {
    const divisor = matrix[pivot][pivot];
    if (Math.abs(divisor) < 1e-10) return null;
    for (let column = pivot; column <= size; column++) {
      matrix[pivot][column] /= divisor;
    }
    for (let row = 0; row < size; row++) {
      if (row === pivot) continue;
      const factor = matrix[row][pivot];
      for (let column = pivot; column <= size; column++) {
        matrix[row][column] -= factor * matrix[pivot][column];
      }
    }
  }

  const coefficients = matrix.map((row) => row[size]);
  return {
    predict: (lap: number) => {
      const x = (lap - center) / scale;
      return coefficients.reduce((sum, coefficient, power) => sum + coefficient * x ** power, 0);
    },
    midpointSlope: (coefficients[1] ?? 0) / scale,
  };
}

export type StintConsistency = {
  stint: number;
  compound: string;
  firstLap: number;
  lastLap: number;
  cleanLaps: number;
  /** Seconds per lap the stint trend changes (negative = getting faster, fuel burn). */
  trend: number;
  /** RMS spread around the trend, seconds. */
  spread: number;
  mistakeLaps: number[];
};

export type Consistency = {
  score: number | null;
  spread: number | null;
  scaledSpread: number | null;
  cleanLaps: number;
  stints: StintConsistency[];
  mistakeLaps: number[];
  excluded: { lap: number; reason: string }[];
};

export type DebriefStint = {
  "start-lap"?: number | string;
  "end-lap"?: number | string;
};

type DebriefClassificationEntry = {
  position?: number | string | null;
  name?: string | null;
  team?: string | null;
  best_lap_str?: string | null;
  best_lap_ms?: number | string | null;
  laps?: number | string | null;
  time_s?: number | string | null;
  pits?: number | string | null;
  status?: string | null;
  points?: number | string | null;
};

type DebriefRaceStory = {
  player_name?: string | null;
  classification?: DebriefClassificationEntry[];
  position_history?: { lap?: number | string; position?: number | string }[];
  pace_delta?: { lap?: number | string; delta_ms?: number | string }[];
  overtakes_made?: unknown[];
  overtakes_suffered?: unknown[];
  fastest_lap?: { name?: string | null; lap_time_str?: string | null } | null;
};

type DebriefResult = {
  name?: string | null;
  position?: number | string | null;
  best_lap?: string | null;
  s1?: string | null;
  s2?: string | null;
  s3?: string | null;
};

type QualifyingDebrief = {
  position: number;
  best_lap_s: number | null;
  gap_to_pole_s: number | null;
  gap_to_car_ahead_s: number | null;
  sector_gap_to_pole_s: (number | null)[] | null;
  sector_gap_to_car_ahead_s: (number | null)[] | null;
  field_size: number;
};

export function splitStints(laps: DebriefLap[]): DebriefLap[][] {
  const sorted = [...laps].sort((a, b) => a.lap - b.lap);
  const recordedPitLaps = recordedPitStopLaps(sorted);
  const compoundChanges = compoundChangeLaps(sorted).filter(
    (lap) => !recordedPitLaps.some((pitLap) => Math.abs(pitLap - lap) <= 1),
  );
  const pitLaps = new Set([...recordedPitLaps, ...compoundChanges]);
  const groups: DebriefLap[][] = [];
  let cur: DebriefLap[] = [];
  let compound = sorted[0]?.current_tyre_compound;
  for (const l of sorted) {
    if (cur.length && compoundChanges.includes(l.lap)) {
      groups.push(cur);
      cur = [];
    }
    const nextCompound = l.current_tyre_compound;
    compound = cur.length ? compound : nextCompound || compound;
    cur.push({ ...l, current_tyre_compound: compound });
    if (pitLaps.has(l.lap)) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function graphConsistencyScore(
  laps: DebriefLap[],
  uploadedStints?: DebriefStint[] | null,
): { score: number | null; cleanLaps: number } {
  const pitLapNumbers = new Set(
    laps.filter((lap) => Number(lap.pit_status || 0) === 1).map((lap) => Number(lap.lap)),
  );
  const groups: DebriefLap[][] = [];
  if (uploadedStints?.length) {
    for (const stint of uploadedStints) {
      const startLap = Number(stint["start-lap"]);
      const endLap = Number(stint["end-lap"]);
      const group = laps.filter((lap) => Number(lap.lap) >= startLap && Number(lap.lap) <= endLap);
      if (group.length) groups.push(group);
    }
  } else {
    let currentGroup: DebriefLap[] = [];
    let currentCompound: string | null | undefined = laps[0]?.current_tyre_compound;
    for (const lap of laps) {
      const compound = lap.current_tyre_compound;
      if (currentGroup.length && compound !== currentCompound) {
        groups.push(currentGroup);
        currentGroup = [];
        currentCompound = compound;
      }
      currentGroup.push(lap);
      if (Number(lap.pit_status || 0) === 1) {
        groups.push(currentGroup);
        currentGroup = [];
        currentCompound = null;
      }
    }
    if (currentGroup.length) groups.push(currentGroup);
  }
  let totalCleanLaps = 0;
  const stintStats: { cv: number; cleanLaps: number }[] = [];

  for (const group of groups) {
    const times = group
      .filter((lap) => {
        const lapNumber = Number(lap.lap);
        return (
          lapNumber !== 1 &&
          Number(lap.pit_status || 0) !== 1 &&
          !(Number(lap.sc_status || 0) > 0) &&
          !pitLapNumbers.has(lapNumber - 1)
        );
      })
      .map((lap) => lapSeconds(lap.lap_time))
      .filter((time): time is number => time !== null);
    if (times.length < 3) continue;

    const center = median(times);
    const mad = median(times.map((time) => Math.abs(time - center)));
    const deviationLimit = Math.max(mad * 3, center * 0.005);
    const sample = times.map(
      (time) => center + Math.max(-deviationLimit, Math.min(deviationLimit, time - center)),
    );
    const mean = sample.reduce((sum, time) => sum + time, 0) / sample.length;
    const variance = sample.reduce((sum, time) => sum + (time - mean) ** 2, 0) / sample.length;
    stintStats.push({
      cv: center > 0 ? Math.sqrt(variance) / center : 0,
      cleanLaps: times.length,
    });
    totalCleanLaps += times.length;
  }

  if (totalCleanLaps < 3 || stintStats.length === 0)
    return { score: null, cleanLaps: totalCleanLaps };
  const totalCv = stintStats.reduce(
    (sum, stint) => sum + stint.cv * (stint.cleanLaps / totalCleanLaps),
    0,
  );
  return {
    score: Math.round(Math.max(0, Math.min(100, 100 - totalCv * 1200)) * 10) / 10,
    cleanLaps: totalCleanLaps,
  };
}

/** Recorded pit flags or a sustained compound transition, never a one-lap glitch. */
export function verifiedPitLaps(laps: DebriefLap[]): number[] {
  const sorted = [...laps].sort((a, b) => a.lap - b.lap);
  const recorded = recordedPitStopLaps(sorted);
  const inferred = compoundChangeLaps(sorted).filter(
    (lap) => !recorded.some((pitLap) => Math.abs(pitLap - lap) <= 1),
  );
  return [...recorded, ...inferred].sort((a, b) => a - b);
}

function recordedPitStopLaps(laps: DebriefLap[]): number[] {
  const stops: number[] = [];
  let confirmedLap: number | null = null;
  let previousActiveLap: number | null = null;

  const finishStop = () => {
    if (confirmedLap !== null) stops.push(confirmedLap);
    confirmedLap = null;
    previousActiveLap = null;
  };

  for (const lap of laps) {
    if (Number(lap.pit_status || 0) <= 0) {
      finishStop();
      continue;
    }
    if (previousActiveLap !== null && lap.lap > previousActiveLap + 1) finishStop();
    if (Number(lap.pit_status || 0) === 1) confirmedLap ??= lap.lap;
    previousActiveLap = lap.lap;
  }
  finishStop();
  return stops;
}

function compoundChangeLaps(laps: DebriefLap[]): number[] {
  const changes: number[] = [];
  let compound = laps.find((lap) => lap.current_tyre_compound)?.current_tyre_compound;
  for (let i = 1; i < laps.length - 1; i++) {
    const previous = laps[i - 1];
    const current = laps[i];
    const next = laps[i + 1];
    if (
      current.lap === previous.lap + 1 &&
      next.lap === current.lap + 1 &&
      current.current_tyre_compound &&
      current.current_tyre_compound !== compound &&
      current.current_tyre_compound === next.current_tyre_compound
    ) {
      changes.push(previous.lap);
      compound = current.current_tyre_compound;
    }
  }
  return changes;
}

export function classifyQualifyingLaps(laps: DebriefLap[]) {
  const sorted = [...laps].sort((a, b) => a.lap - b.lap);
  const valid = (l: DebriefLap) =>
    l.is_valid !== false && !l.invalid && Number(l.sc_status || 0) === 0;
  const candidates = sorted.filter(
    (l, i) =>
      valid(l) &&
      !l.out_lap &&
      !l.in_lap &&
      Number(l.pit_status || 0) === 0 &&
      !(i > 0 && Number(sorted[i - 1].pit_status || 0) > 0),
  );
  const times = candidates
    .map((l) => lapSeconds(l.lap_time))
    .filter((t): t is number => t !== null);
  const best = times.length ? Math.min(...times) : null;
  return sorted.map((l, i) => {
    const time = lapSeconds(l.lap_time);
    const role =
      l.in_lap || Number(l.pit_status || 0) > 0
        ? "in-lap"
        : l.out_lap || (i > 0 && Number(sorted[i - 1].pit_status || 0) > 0)
          ? "out-lap"
          : !valid(l) || time === null
            ? "invalid"
            : best !== null && time <= best * 1.08 + 1e-9
              ? "push"
              : "cooldown/recharge";
    return { lap: l.lap, role, time_s: time };
  });
}

/** Calculates trend diagnostics and the graphs-tab consistency rating. */
export function raceConsistency(
  laps: DebriefLap[],
  uploadedStints?: DebriefStint[] | null,
): Consistency {
  const sorted = [...laps].filter((l) => Number(l.lap) > 0).sort((a, b) => a.lap - b.lap);
  const graphConsistency = graphConsistencyScore(sorted, uploadedStints);
  const pitLaps = new Set(verifiedPitLaps(sorted));
  const neutralLaps = new Set(sorted.filter((l) => Number(l.sc_status || 0) > 0).map((l) => l.lap));
  const excluded: { lap: number; reason: string }[] = [];
  const isClean = (l: DebriefLap) => {
    const why =
      l.lap === 1
        ? "Lap 1"
        : pitLaps.has(l.lap)
          ? "Pit lap"
          : pitLaps.has(l.lap - 1)
            ? "Out lap"
            : neutralLaps.has(l.lap)
              ? "Safety car / VSC / red flag"
              : neutralLaps.has(l.lap - 1)
                ? "Restart lap"
                : lapSeconds(l.lap_time) === null
                  ? "No time"
                  : "";
    if (why) excluded.push({ lap: l.lap, reason: why });
    return !why;
  };
  const candidates = sorted.filter(isClean);
  const best = Math.min(...candidates.map((l) => lapSeconds(l.lap_time) ?? Infinity));
  const clean = new Set(
    candidates
      .filter((l) => {
        // Only clearly non-racing laps (e.g. an unflagged red flag) are dropped;
        // ordinary slow laps stay in and are capped, so they still cost points.
        const ok = (lapSeconds(l.lap_time) ?? Infinity) <= best * 1.3;
        if (!ok) excluded.push({ lap: l.lap, reason: "Over 130% of best lap" });
        return ok;
      })
      .map((l) => l.lap),
  );

  const stints: StintConsistency[] = [];
  splitStints(sorted).forEach((group, i) => {
    const pts = group
      .filter((l) => clean.has(l.lap))
      .map((l) => ({ x: l.lap, y: lapSeconds(l.lap_time) ?? 0 }));
    if (pts.length < 3) return;
    const n = pts.length;
    const degree = n >= 6 ? 2 : 1;
    const fittedTrend = n >= 4 ? fitPaceTrend(pts, degree) : null;
    const mx = pts.reduce((a, p) => a + p.x, 0) / n;
    const my = pts.reduce((a, p) => a + p.y, 0) / n;
    const slope = fittedTrend?.midpointSlope ?? -0.06;
    const residuals = pts.map((p) => p.y - (fittedTrend?.predict(p.x) ?? my + slope * (p.x - mx)));
    const capped = residuals.map((r) => Math.max(-RESIDUAL_CAP_S, Math.min(RESIDUAL_CAP_S, r)));
    const dof = Math.max(1, n - (fittedTrend ? degree + 1 : 1));
    const rms = Math.sqrt(capped.reduce((a, r) => a + r * r, 0) / dof);
    // Robust spread: traffic / DRS-train laps are outliers, not inconsistency.
    // Blend a MAD-based sigma with the capped RMS so a few lost laps don't
    // dominate, while mistakes are still penalised separately below.
    const med = median(residuals);
    const mad = 1.4826 * median(residuals.map((r) => Math.abs(r - med)));
    const spread = Math.min(rms, 0.7 * mad + 0.3 * rms);
    stints.push({
      stint: i + 1,
      compound: group[0]?.current_tyre_compound || "",
      firstLap: group[0].lap,
      lastLap: group[group.length - 1].lap,
      cleanLaps: n,
      trend: Math.round(slope * 1000) / 1000,
      spread: Math.round(spread * 1000) / 1000,
      mistakeLaps: pts.filter((_, k) => residuals[k] > MISTAKE_S).map((p) => p.x),
    });
  });

  const cleanLaps = stints.reduce((a, s) => a + s.cleanLaps, 0);
  excluded.sort((a, b) => a.lap - b.lap);
  if (!cleanLaps)
    return {
      score: graphConsistency.score,
      spread: null,
      scaledSpread: null,
      cleanLaps: graphConsistency.cleanLaps,
      stints,
      mistakeLaps: [],
      excluded,
    };
  const spread = stints.reduce((a, s) => a + s.spread * (s.cleanLaps / cleanLaps), 0);
  const ref = median(
    sorted.filter((l) => clean.has(l.lap)).map((l) => lapSeconds(l.lap_time) ?? 0),
  );
  const scaled = spread * (REFERENCE_LAP_S / ref);
  return {
    score: graphConsistency.score,
    spread: Math.round(spread * 1000) / 1000,
    scaledSpread: Math.round(scaled * 1000) / 1000,
    cleanLaps: graphConsistency.cleanLaps,
    stints,
    mistakeLaps: stints.flatMap((s) => s.mistakeLaps),
    excluded,
  };
}

const avgWear = (w?: DebriefLap["tyre_wear"]) =>
  w ? ((w.FL ?? 0) + (w.FR ?? 0) + (w.RL ?? 0) + (w.RR ?? 0)) / 4 : null;

type DebriefOtherDriver = {
  name?: string;
  team?: string;
  position?: number | string | null;
  lap_history?: DebriefLap[];
};

export type DebriefSession = {
  track_name: string;
  category: string;
  session_type?: string | null;
  driver_name?: string;
  starting_position?: number | null;
  finishing_position?: number | null;
  lap_history?: DebriefLap[];
  stints?: DebriefStint[] | null;
  other_driver_lap_histories?: DebriefOtherDriver[];
  race_story?: DebriefRaceStory;
  results?: DebriefResult[];
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Compact, number-only summary of one session for the model. */
const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);

/** Race-engineer display format: two-digit minutes, seconds and milliseconds. */
export function formatLapTime(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  const totalMilliseconds = Math.round(seconds * 1000);
  const minutes = Math.floor(totalMilliseconds / 60_000);
  const remainingMilliseconds = totalMilliseconds % 60_000;
  const wholeSeconds = Math.floor(remainingMilliseconds / 1000);
  const milliseconds = remainingMilliseconds % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`;
}

/** Compact summary of another session from the same weekend (results only). */
export function buildWeekendSessionSummary(s: DebriefSession) {
  const rows = Array.isArray(s.results) ? s.results : [];
  return {
    session: s.session_type || s.category,
    category: s.category,
    player_grid: s.starting_position ?? null,
    player_finish: s.finishing_position ?? null,
    results: rows.slice(0, 30).map((r) => ({
      pos: num(r.position),
      name: String(r.name || ""),
      team: String((r as { team?: string }).team || ""),
      best_lap_s: lapSeconds(r.best_lap),
      sectors_s: [lapSeconds(r.s1), lapSeconds(r.s2), lapSeconds(r.s3)],
    })),
  };
}

export function buildDebriefFacts(s: DebriefSession, weekend: DebriefSession[] = []) {
  const laps = (s.lap_history ?? [])
    .filter((l) => Number(l?.lap) > 0)
    .sort((a, b) => a.lap - b.lap);
  const isQuali = /quali|shootout/i.test(`${s.category} ${s.session_type ?? ""}`);
  const consistency = isQuali ? null : raceConsistency(laps, s.stints);
  const pitLaps = verifiedPitLaps(laps);
  const times = laps.map((l) => lapSeconds(l.lap_time)).filter((t): t is number => t !== null);
  const bestLap = times.length ? Math.min(...times) : null;
  const excludedLaps = new Set(consistency?.excluded.map((entry) => entry.lap) ?? []);
  const cleanRaceLaps = isQuali
    ? []
    : laps
        .filter((lap) => !excludedLaps.has(lap.lap))
        .map((lap) => ({ lap: lap.lap, time_s: lapSeconds(lap.lap_time) }))
        .filter((lap): lap is { lap: number; time_s: number } => lap.time_s !== null);
  const cleanLapsByTime = [...cleanRaceLaps].sort((a, b) => a.time_s - b.time_s);
  const bestCleanLap = cleanLapsByTime[0] ?? null;
  const slowestCleanLap = cleanLapsByTime.at(-1) ?? null;
  const cleanPlayerLapTimes = new Map(cleanRaceLaps.map((lap) => [lap.lap, lap.time_s]));

  const stints = splitStints(laps).map((g, i) => {
    const first = g[0];
    const last = g[g.length - 1];
    const startWear = avgWear(first.tyre_wear);
    const endWear = avgWear(last.tyre_wear);
    const wear = startWear !== null && endWear !== null ? endWear - startWear : null;
    const t = g.map((l) => lapSeconds(l.lap_time)).filter((x): x is number => x !== null);
    const stintCleanLaps = cleanRaceLaps.filter(
      (lap) => lap.lap >= first.lap && lap.lap <= last.lap,
    );
    const earlyLaps = stintCleanLaps.slice(0, Math.floor(stintCleanLaps.length / 2));
    const lateLaps = stintCleanLaps.slice(Math.ceil(stintCleanLaps.length / 2));
    const bestSectors = Object.fromEntries(
      (["s1", "s2", "s3"] as const).flatMap((sector) => {
        const best = g
          .filter((lap) => !excludedLaps.has(lap.lap))
          .map((lap) => ({ lap: lap.lap, time_s: lapSeconds(lap[sector]) }))
          .filter((entry): entry is { lap: number; time_s: number } => entry.time_s !== null)
          .sort((a, b) => a.time_s - b.time_s)[0];
        return best
          ? [[sector, { lap: best.lap, time_s: r3(best.time_s), lap_time: formatLapTime(best.time_s) }]]
          : [];
      }),
    );
    const stintBest = [...stintCleanLaps].sort((a, b) => a.time_s - b.time_s)[0];
    const paceChange =
      earlyLaps.length >= 2 && lateLaps.length >= 2
        ? median(lateLaps.map((lap) => lap.time_s)) - median(earlyLaps.map((lap) => lap.time_s))
        : null;
    return {
      stint: i + 1,
      compound: first.current_tyre_compound || "",
      laps: `${first.lap}-${last.lap}`,
      length: g.length,
      clean_laps: stintCleanLaps.length,
      clean_avg_lap_s: stintCleanLaps.length
        ? r3(stintCleanLaps.reduce((sum, lap) => sum + lap.time_s, 0) / stintCleanLaps.length)
        : null,
      clean_median_lap_s: stintCleanLaps.length
        ? r3(median(stintCleanLaps.map((lap) => lap.time_s)))
        : null,
      best_clean_lap: stintBest
        ? {
            lap: stintBest.lap,
            time_s: r3(stintBest.time_s),
            lap_time: formatLapTime(stintBest.time_s),
          }
        : null,
      clean_pace_change_s: paceChange === null ? null : r3(paceChange),
      best_sectors: bestSectors,
      start_wear_pct: startWear === null ? null : r3(startWear),
      wear_change_pct: wear === null ? null : r3(wear),
      avg_wear_per_lap_pct: wear !== null && g.length > 1 ? r3(wear / (g.length - 1)) : null,
      end_wear_pct: endWear === null ? null : r3(endWear),
      worst_tyre_end_pct: last.tyre_wear
        ? r3(
            Math.max(
              last.tyre_wear.FL ?? 0,
              last.tyre_wear.FR ?? 0,
              last.tyre_wear.RL ?? 0,
              last.tyre_wear.RR ?? 0,
            ),
          )
        : null,
      best_lap_s: t.length ? r3(Math.min(...t)) : null,
      median_lap_s: t.length ? r3(median(t)) : null,
    };
  });

  const story: DebriefRaceStory = s.race_story ?? {};
  const overtakeEvents = raceOvertakeEventsFor(story);
  const player = String(story.player_name || s.driver_name || "").toUpperCase();
  const cls = story.classification ?? [];
  const resultBestLap = (entry: DebriefClassificationEntry): number | null => {
    const fromString = lapSeconds(entry.best_lap_str);
    if (fromString !== null) return fromString;
    const milliseconds = Number(entry.best_lap_ms);
    return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds / 1000 : null;
  };
  const me =
    cls.find((c) => driverMatches(c.name, player)) ??
    cls.find((c) => Number(c.position) === Number(s.finishing_position));
  const classifiedBestLap = me ? resultBestLap(me) : null;
  const playerBestLap = classifiedBestLap ?? bestCleanLap?.time_s ?? null;
  const positionedResults = cls
    .map((entry) => ({ entry, position: Number(entry.position) }))
    .filter(({ position }) => Number.isInteger(position) && position > 0)
    .sort((a, b) => a.position - b.position);
  const bestLapResults = cls
    .map((entry) => ({ entry, best: resultBestLap(entry) }))
    .filter((row): row is { entry: DebriefClassificationEntry; best: number } => row.best !== null)
    .sort((a, b) => a.best - b.best);
  const bestLapRank = me ? bestLapResults.findIndex((row) => row.entry === me) + 1 : 0;
  const nearby = me
    ? positionedResults
        .filter(
          ({ entry, position }) => entry !== me && Math.abs(position - Number(me.position)) === 1,
        )
        .map((c) => {
          const rivalBestLap = resultBestLap(c.entry);
          return {
            pos: c.position,
            name: c.entry.name,
            team: c.entry.team,
            best_lap_s: rivalBestLap,
            best_lap: formatLapTime(rivalBestLap),
            gap_to_driver_best_s:
              playerBestLap !== null && rivalBestLap !== null
                ? r3(playerBestLap - rivalBestLap)
                : null,
            rival_time_minus_driver_s:
              Number(c.entry.laps) === Number(me.laps) &&
              Number.isFinite(Number(c.entry.time_s)) &&
              Number.isFinite(Number(me.time_s))
                ? r3(Number(c.entry.time_s) - Number(me.time_s))
                : null,
            pits: c.entry.pits,
            status: c.entry.status,
          };
        })
    : [];
  const fastestClassified = bestLapResults[0];
  const positionHistory = (story.position_history ?? [])
    .map((entry) => ({ lap: Number(entry.lap), position: Number(entry.position) }))
    .filter(
      (entry) =>
        Number.isFinite(entry.lap) &&
        entry.lap > 0 &&
        Number.isInteger(entry.position) &&
        entry.position > 0,
    )
    .sort((a, b) => a.lap - b.lap);
  const cleanLapNumbers = new Set(cleanRaceLaps.map((lap) => lap.lap));
  const fieldPace = (story.pace_delta ?? [])
    .filter(
      (entry) => cleanLapNumbers.has(Number(entry.lap)) && Number.isFinite(Number(entry.delta_ms)),
    )
    .map((entry) => ({ lap: Number(entry.lap), delta_ms: Number(entry.delta_ms) }))
    .sort((a, b) => a.delta_ms - b.delta_ms);
  const position = Number(me?.position ?? s.finishing_position);
  const startingPosition = Number(s.starting_position);
  const finishingPosition = Number(me?.position ?? s.finishing_position);
  const positionGained =
    Number.isFinite(startingPosition) &&
    startingPosition > 0 &&
    Number.isFinite(finishingPosition) &&
    finishingPosition > 0
      ? startingPosition - finishingPosition
      : null;
  const raceComparison = !isQuali
    ? {
        position: Number.isFinite(position) && position > 0 ? position : null,
        position_gained: positionGained,
        field_size: positionedResults.length,
        official_best_lap_s: playerBestLap === null ? null : r3(playerBestLap),
        official_best_lap: formatLapTime(playerBestLap),
        official_best_lap_rank: bestLapRank || null,
        gap_to_fastest_s:
          playerBestLap !== null && fastestClassified
            ? r3(playerBestLap - fastestClassified.best)
            : null,
        fastest_driver: fastestClassified?.entry.name ?? null,
        nearby_drivers: nearby,
        position_history: positionHistory.length
          ? {
              first: positionHistory[0],
              last: positionHistory[positionHistory.length - 1],
              best_position: Math.min(...positionHistory.map((entry) => entry.position)),
              worst_position: Math.max(...positionHistory.map((entry) => entry.position)),
            }
          : null,
        clean_lap_field_pace: fieldPace.length
          ? {
              median_delta_ms: r3(median(fieldPace.map((entry) => entry.delta_ms))),
              best_lap: fieldPace[0],
              worst_lap: fieldPace[fieldPace.length - 1],
              laps_compared: fieldPace.length,
            }
          : null,
      }
    : null;

  const driverLapComparisons = !isQuali
    ? (s.other_driver_lap_histories ?? [])
        .map((driver) => {
          const driverLaps = (driver.lap_history ?? [])
            .filter((lap) => Number(lap?.lap) > 0)
            .sort((a, b) => a.lap - b.lap);
          const excluded = new Set(raceConsistency(driverLaps).excluded.map((entry) => entry.lap));
          const clean = driverLaps.flatMap((lap) => {
            const time = lapSeconds(lap.lap_time);
            return time !== null && !excluded.has(lap.lap)
              ? [
                  {
                    lap: lap.lap,
                    time_s: time,
                    compound: lap.current_tyre_compound || "",
                    tyre_wear: lap.tyre_wear,
                  },
                ]
              : [];
          });
          const cleanTimes = clean.map((lap) => lap.time_s);
          const best = [...clean].sort((a, b) => a.time_s - b.time_s)[0];
          const rivalCleanByLap = new Map(clean.map((lap) => [lap.lap, lap.time_s]));
          const lapDeltas = [...cleanPlayerLapTimes]
            .flatMap(([lap, playerTime]) => {
              const driverTime = rivalCleanByLap.get(lap);
              return driverTime === undefined
                ? []
                : [
                    {
                      lap,
                      player_time_s: r3(playerTime),
                      driver_time_s: r3(driverTime),
                      player_minus_driver_s: r3(playerTime - driverTime),
                      player_lap_time: formatLapTime(playerTime),
                      driver_lap_time: formatLapTime(driverTime),
                    },
                  ];
            })
            .slice(0, 60);
          const driverStints = splitStints(driverLaps).map((group, index) => {
            const first = group[0];
            const last = group[group.length - 1];
            const stintClean = clean.filter((lap) => lap.lap >= first.lap && lap.lap <= last.lap);
            const startWear = avgWear(first.tyre_wear);
            const endWear = avgWear(last.tyre_wear);
            const stintBest = [...stintClean].sort((a, b) => a.time_s - b.time_s)[0];
            return {
              stint: index + 1,
              laps: `${first.lap}-${last.lap}`,
              length: group.length,
              compound: first.current_tyre_compound || "",
              clean_laps: stintClean.length,
              clean_median_lap_s: stintClean.length
                ? r3(median(stintClean.map((lap) => lap.time_s)))
                : null,
              best_clean_lap: stintBest
                ? { lap: stintBest.lap, time_s: r3(stintBest.time_s) }
                : null,
              wear_change_pct:
                startWear !== null && endWear !== null ? r3(endWear - startWear) : null,
              end_wear_pct: endWear === null ? null : r3(endWear),
            };
          });
          return {
            name: driver.name || "",
            team: driver.team || "",
            position: Number(driver.position) > 0 ? Number(driver.position) : null,
            laps_completed: driverLaps.length,
            clean_laps: clean.length,
            best_clean_lap: best ? { lap: best.lap, time_s: r3(best.time_s) } : null,
            median_clean_lap_s: cleanTimes.length ? r3(median(cleanTimes)) : null,
            lap_deltas: lapDeltas,
            lap_times_s: driverLaps.map((lap) => {
              const t = lapSeconds(lap.lap_time);
              return t === null ? null : r3(t);
            }),
            lap_times: driverLaps.map((lap) => {
              const t = lapSeconds(lap.lap_time);
              return { lap: lap.lap, time_s: t === null ? null : r3(t), lap_time: formatLapTime(t) };
            }),
            pit_laps: verifiedPitLaps(driverLaps),
            stints: driverStints,
          };
        })
        .filter((driver) => driver.name)
        .sort((a, b) => {
          const playerPosition = Number(s.finishing_position);
          if (a.position === null || b.position === null || !Number.isFinite(playerPosition)) {
            return b.clean_laps - a.clean_laps;
          }
          return Math.abs(a.position - playerPosition) - Math.abs(b.position - playerPosition);
        })
        .map((driver, index) => ({
          ...driver,
          // Full per-lap deltas only for the closest rivals; everyone keeps their raw lap times.
          lap_deltas: index < 8 ? driver.lap_deltas : [],
        }))
    : [];

  const lastLap = laps[laps.length - 1];
  const damage = lastLap?.damage
    ? Object.fromEntries(
        Object.entries(lastLap.damage).filter(([, v]) =>
          typeof v === "number" ? v > 0 : v === true,
        ),
      )
    : {};

  let quali: QualifyingDebrief | null = null;
  if (isQuali && Array.isArray(s.results)) {
    const rows = s.results.map((r) => ({
      pos: Number(r.position),
      name: String(r.name || ""),
      best: lapSeconds(r.best_lap),
      s1: lapSeconds(r.s1),
      s2: lapSeconds(r.s2),
      s3: lapSeconds(r.s3),
    }));
    const mine = rows.find((r) => driverMatches(r.name, s.driver_name));
    const pole = rows.find((r) => r.pos === 1);
    const ahead = mine ? rows.find((r) => r.pos === mine.pos - 1) : undefined;
    const gap = (a?: number | null, b?: number | null) =>
      a != null && b != null ? r3(a - b) : null;
    quali = mine
      ? {
          position: mine.pos,
          best_lap_s: mine.best,
          best_lap: formatLapTime(mine.best),
          gap_to_pole_s: gap(mine.best, pole?.best),
          gap_to_car_ahead_s: gap(mine.best, ahead?.best),
          sector_gap_to_pole_s: pole
            ? [gap(mine.s1, pole.s1), gap(mine.s2, pole.s2), gap(mine.s3, pole.s3)]
            : null,
          sector_gap_to_car_ahead_s: ahead
            ? [gap(mine.s1, ahead.s1), gap(mine.s2, ahead.s2), gap(mine.s3, ahead.s3)]
            : null,
          field_size: rows.length,
        }
      : null;
  }

  const fuelStart = laps[0]?.fuel_kg ?? null;
  const fuelEnd = lastLap?.fuel_kg ?? null;
  const paceLapNumbers = new Set(
    isQuali
      ? classifyQualifyingLaps(laps)
          .filter((lap) => lap.role === "push")
          .map((lap) => lap.lap)
      : cleanRaceLaps.map((lap) => lap.lap),
  );
  const bestSectors = Object.fromEntries(
    (["s1", "s2", "s3"] as const).flatMap((sector) => {
      const best = laps
        .filter((lap) => paceLapNumbers.has(lap.lap))
        .map((lap) => ({ lap: lap.lap, time_s: lapSeconds(lap[sector]) }))
        .filter((entry): entry is { lap: number; time_s: number } => entry.time_s !== null)
        .sort((a, b) => a.time_s - b.time_s)[0];
      return best
        ? [[sector, { lap: best.lap, time_s: r3(best.time_s), lap_time: formatLapTime(best.time_s) }]]
        : [];
    }),
  );
  return {
    track: s.track_name,
    session: s.session_type || s.category,
    category: s.category,
    driver: s.driver_name,
    lap_time_format: "mm:ss.mmm",
    grid: s.starting_position ?? null,
    finish: s.finishing_position ?? null,
    status: me?.status || null,
    points: me?.points ?? null,
    laps_completed: laps.length,
    best_lap_s: bestLap !== null ? r3(bestLap) : null,
    lap_pace: {
      best_clean_lap: bestCleanLap && {
        ...bestCleanLap,
        time_s: r3(bestCleanLap.time_s),
        lap_time: formatLapTime(bestCleanLap.time_s),
      },
      slowest_clean_lap: slowestCleanLap && {
        ...slowestCleanLap,
        time_s: r3(slowestCleanLap.time_s),
        lap_time: formatLapTime(slowestCleanLap.time_s),
      },
      median_clean_lap_s: cleanRaceLaps.length
        ? r3(median(cleanRaceLaps.map((lap) => lap.time_s)))
        : null,
      clean_laps: cleanRaceLaps.length,
      best_sectors: bestSectors,
    },
    pit_laps: pitLaps,
    pit_stops: pitLaps.length,
    qualifying_laps: isQuali ? classifyQualifyingLaps(laps) : null,
    push_lap_times_s: isQuali
      ? classifyQualifyingLaps(laps)
          .filter((l) => l.role === "push")
          .map((l) => l.time_s)
      : null,
    push_laps: isQuali
      ? classifyQualifyingLaps(laps)
          .filter((l) => l.role === "push")
          .map((l) => ({ lap: l.lap, time_s: l.time_s, lap_time: formatLapTime(l.time_s) }))
      : null,
    safety_car_laps: laps.filter((l) => Number(l.sc_status || 0) > 0).map((l) => l.lap),
    fuel_used_kg: fuelStart !== null && fuelEnd !== null ? r3(fuelStart - fuelEnd) : null,
    fuel_left_kg: fuelEnd,
    stints: isQuali ? [] : stints,
    race_comparison: raceComparison,
    driver_lap_comparisons: driverLapComparisons,
    consistency: consistency && {
      score: consistency.score,
      clean_laps: consistency.cleanLaps,
    },
    lap_times_s: laps.map((l) => {
      const t = lapSeconds(l.lap_time);
      return t === null ? null : r3(t);
    }),
    lap_times: laps.map((l) => {
      const t = lapSeconds(l.lap_time);
      return { lap: l.lap, time_s: t === null ? null : r3(t), lap_time: formatLapTime(t) };
    }),
    overtakes_made: Array.isArray(story.overtakes_made) ? overtakeEvents.made.length : null,
    overtakes_suffered: Array.isArray(story.overtakes_suffered)
      ? overtakeEvents.suffered.length
      : null,
    fastest_lap_of_race: story.fastest_lap
      ? { name: story.fastest_lap.name, time: story.fastest_lap.lap_time_str }
      : null,
    nearby_rivals: nearby,
    final_damage: damage,
    quali,
    full_classification: (story.classification ?? []).slice(0, 30).map((c) => ({
      pos: num(c.position),
      name: c.name || "",
      team: c.team || "",
      laps: num(c.laps),
      pits: num(c.pits),
      status: c.status || null,
      points: num(c.points),
      best_lap: c.best_lap_str || null,
      best_lap_formatted: formatLapTime(resultBestLap(c)),
    })),
    player_position_by_lap: (story.position_history ?? [])
      .map((p) => [num(p.lap), num(p.position)])
      .filter(([l, p]) => l !== null && p !== null),
    overtakes_made_detail: overtakeEvents.made.slice(0, 40),
    overtakes_suffered_detail: Array.isArray(story.overtakes_suffered)
      ? overtakeEvents.suffered.slice(0, 40)
      : [],
    other_weekend_sessions: weekend.filter((w) => w !== s).map(buildWeekendSessionSummary),
  };
}

export type DebriefFacts = ReturnType<typeof buildDebriefFacts>;
