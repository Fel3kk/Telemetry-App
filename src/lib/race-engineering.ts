import { seconds } from "./telemetry-comparison";

export type EngineeringLap = {
  lap?: number;
  lap_time?: string;
  ms?: number;
  s1?: string | number;
  s2?: string | number;
  s3?: string | number;
  current_tyre_compound?: string | null;
  tyre_wear?: Record<string, number | null | undefined>;
  fuel_kg?: number | null;
  is_valid?: boolean;
  invalid?: boolean;
  in_lap?: boolean;
  out_lap?: boolean;
  pit_status?: number | string;
  sc_status?: number | string;
};

export type EngineeringSession = {
  id: string;
  category: string;
  session_type?: string | null;
  session_date?: string | null;
  lap_history: EngineeringLap[];
};

export function isEngineeringSession(
  session: Pick<EngineeringSession, "category" | "session_type">,
) {
  const label = `${session.category} ${session.session_type ?? ""}`;
  return /practice|\bfp[123]\b|\bp[123]\b|qualif|shootout|\bq[123]\b/i.test(label);
}

function timeSeconds(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value > 1000 ? value / 1000 : value;
  }
  return seconds(value);
}

function lapSeconds(lap: EngineeringLap) {
  return timeSeconds(lap.lap_time) ?? timeSeconds(lap.ms);
}

function isActive(value: number | string | undefined, pattern: RegExp) {
  if (value == null || value === "") return false;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric > 0 : pattern.test(String(value));
}

function cleanLap(lap: EngineeringLap) {
  return (
    lap.is_valid !== false &&
    !lap.invalid &&
    !lap.in_lap &&
    !lap.out_lap &&
    !isActive(lap.pit_status, /PIT|LANE|IN_LAP|OUT_LAP/i) &&
    !isActive(lap.sc_status, /SC|SAFETY|VSC|RED/i)
  );
}

function sectors(lap: EngineeringLap) {
  return {
    s1: timeSeconds(lap.s1),
    s2: timeSeconds(lap.s2),
    s3: timeSeconds(lap.s3),
  };
}

export function theoreticalBestLap(sessions: EngineeringSession[]) {
  const bestBySector: Record<
    "s1" | "s2" | "s3",
    { time: number; session: string; lap: number } | null
  > = { s1: null, s2: null, s3: null };
  let actualBest: {
    time: number;
    session: string;
    lap: number;
    sectors: ReturnType<typeof sectors>;
  } | null = null;

  for (const session of sessions) {
    for (const lap of session.lap_history) {
      if (!cleanLap(lap)) continue;
      const lapNumber = Number(lap.lap);
      if (!Number.isFinite(lapNumber) || lapNumber <= 0) continue;
      const label = session.session_type || session.category;
      const time = lapSeconds(lap);
      if (time != null && (!actualBest || time < actualBest.time)) {
        actualBest = { time, session: label, lap: lapNumber, sectors: sectors(lap) };
      }
      const lapSectors = sectors(lap);
      for (const key of ["s1", "s2", "s3"] as const) {
        const sectorTime = lapSectors[key];
        if (sectorTime != null && (!bestBySector[key] || sectorTime < bestBySector[key]!.time)) {
          bestBySector[key] = { time: sectorTime, session: label, lap: lapNumber };
        }
      }
    }
  }

  const potentialTime =
    bestBySector.s1 && bestBySector.s2 && bestBySector.s3
      ? bestBySector.s1.time + bestBySector.s2.time + bestBySector.s3.time
      : null;
  const sectorGains = actualBest
    ? (["s1", "s2", "s3"] as const).map((key) => {
        const actual = actualBest!.sectors[key];
        const best = bestBySector[key];
        return {
          sector: key,
          actual,
          best: best?.time ?? null,
          timeSaved: actual != null && best ? Math.max(0, actual - best.time) : null,
        };
      })
    : [];

  return {
    actualBest,
    bestBySector,
    potentialTime,
    timeLeft:
      actualBest && potentialTime != null ? Math.max(0, actualBest.time - potentialTime) : null,
    sectorGains,
  };
}

export type TyreCompound = "Soft" | "Medium" | "Hard";

export type TyrePoint = {
  compound: TyreCompound;
  session: string;
  lap: number;
  stintLap: number;
  wear: number;
  lapTime: number;
};

function tyreCompound(value: string | null | undefined): TyreCompound | null {
  const label = String(value ?? "")
    .trim()
    .toLowerCase();
  if (label === "s" || label.startsWith("soft")) return "Soft";
  if (label === "m" || label.startsWith("medium")) return "Medium";
  if (label === "h" || label.startsWith("hard")) return "Hard";
  return null;
}

function averageWear(lap: EngineeringLap) {
  const values = Object.values(lap.tyre_wear ?? {}).filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function linearSlope(points: { x: number; y: number }[]) {
  if (points.length < 2) return null;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const denominator = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  if (denominator === 0) return null;
  return (
    points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / denominator
  );
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function tyreDegradation(sessions: EngineeringSession[]) {
  const points: TyrePoint[] = [];
  const timeSlopes: Record<TyreCompound, number[]> = { Soft: [], Medium: [], Hard: [] };
  const wearSlopes: Record<TyreCompound, number[]> = { Soft: [], Medium: [], Hard: [] };
  const current: Partial<
    Record<TyreCompound, { session: string; lap: number; wear: number; stintLap: number }>
  > = {};

  for (const session of sessions) {
    const laps = [...session.lap_history].sort((a, b) => Number(a.lap) - Number(b.lap));
    let activeCompound: TyreCompound | null = null;
    let stintStartLap = 0;
    let stint: TyrePoint[] = [];

    const finishStint = () => {
      if (!activeCompound) return;
      const timeSlope = linearSlope(
        stint.map((point) => ({ x: point.stintLap, y: point.lapTime })),
      );
      const wearSlope = linearSlope(stint.map((point) => ({ x: point.stintLap, y: point.wear })));
      if (timeSlope != null) timeSlopes[activeCompound].push(timeSlope);
      if (wearSlope != null) wearSlopes[activeCompound].push(wearSlope);
      stint = [];
    };

    for (const lap of laps) {
      const lapNumber = Number(lap.lap);
      if (!Number.isFinite(lapNumber) || lapNumber <= 0) continue;
      if (lap.in_lap || isActive(lap.pit_status, /PIT|LANE|IN_LAP|OUT_LAP/i)) {
        finishStint();
        activeCompound = null;
        continue;
      }
      const compound = tyreCompound(lap.current_tyre_compound);
      if (lap.out_lap) {
        finishStint();
        activeCompound = compound;
        stintStartLap = lapNumber;
        continue;
      }
      if (compound !== activeCompound) {
        finishStint();
        activeCompound = compound;
        stintStartLap = lapNumber;
      }
      if (!compound) continue;
      const wear = averageWear(lap);
      const lapTime = lapSeconds(lap);
      if (wear == null || lapTime == null || !cleanLap(lap)) continue;
      const point = {
        compound,
        session: session.session_type || session.category,
        lap: lapNumber,
        stintLap: lapNumber - stintStartLap + 1,
        wear,
        lapTime,
      };
      points.push(point);
      stint.push(point);
      current[compound] = {
        session: point.session,
        lap: lapNumber,
        wear,
        stintLap: point.stintLap,
      };
    }
    finishStint();
  }

  const compounds = (["Soft", "Medium", "Hard"] as const).map((compound) => {
    const latest = current[compound] ?? null;
    const rate = median(wearSlopes[compound].filter((slope) => slope > 0));
    const degradation = median(timeSlopes[compound].filter((slope) => slope > 0));
    const lapsToThreshold =
      latest && latest.wear < 80 && rate != null ? Math.ceil((80 - latest.wear) / rate) : null;
    return {
      compound,
      degradationSecondsPerLap: degradation,
      wearPercentPerLap: rate,
      latest,
      atWearThreshold: points.some((point) => point.compound === compound && point.wear >= 80),
      lapsToThreshold,
    };
  });

  return { points, compounds };
}

export const FUEL_SECONDS_PER_KG = 0.03;

export function fuelCorrectedPace(sessions: EngineeringSession[]) {
  const rows: {
    key: string;
    session: string;
    lap: number;
    fuelKg: number;
    rawTime: number;
    correctedTime: number;
  }[] = [];

  for (const session of sessions) {
    const valid = session.lap_history.flatMap((lap) => {
      const lapNumber = Number(lap.lap);
      const lapTime = lapSeconds(lap);
      const fuelKg = lap.fuel_kg == null ? Number.NaN : Number(lap.fuel_kg);
      return cleanLap(lap) &&
        Number.isFinite(lapNumber) &&
        lapNumber > 0 &&
        lapTime != null &&
        Number.isFinite(fuelKg) &&
        fuelKg >= 0
        ? [{ lapNumber, lapTime, fuelKg }]
        : [];
    });
    const referenceFuel = median(valid.map((row) => row.fuelKg));
    if (referenceFuel == null) continue;
    for (const row of valid) {
      rows.push({
        key: `${session.id}:${row.lapNumber}`,
        session: session.session_type || session.category,
        lap: row.lapNumber,
        fuelKg: row.fuelKg,
        rawTime: row.lapTime,
        correctedTime: row.lapTime - (row.fuelKg - referenceFuel) * FUEL_SECONDS_PER_KG,
      });
    }
  }

  return rows;
}

export function formatEngineeringTime(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  const totalMs = Math.round(value * 1000);
  const minutes = Math.floor(totalMs / 60_000);
  const secondsPart = Math.floor(totalMs / 1000) % 60;
  const milliseconds = totalMs % 1000;
  return `${minutes}:${String(secondsPart).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`;
}
