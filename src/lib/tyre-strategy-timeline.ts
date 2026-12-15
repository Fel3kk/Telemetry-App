import { driverMatches } from "./driver-identity";
import {
  comparisonDrivers,
  neutralizationLabel,
  type ComparisonDriver,
  type ComparisonSession,
  type TelemetryLap,
} from "./telemetry-comparison";

export type TyreStrategyStint = {
  startLap: number;
  endLap: number;
  compound: string;
};

export type TyreStrategyRow = {
  name: string;
  team?: string;
  position: number | null;
  gridPosition: number | null;
  lapsCompleted: number;
  stints: TyreStrategyStint[];
  pitLaps: number[];
};

export type TyreRaceControlLap = {
  lap: number;
  statuses: string[];
};

function position(value: number | string | null | undefined): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isPitLap(lap: TelemetryLap) {
  const status = lap.pit_status;
  if (status == null || status === "") return false;
  const parsed = Number(status);
  return Number.isFinite(parsed) ? parsed > 0 : /PIT|LANE/i.test(String(status));
}

function raceControlStatus(value: string) {
  const text = value.trim();
  if (/^(?:-|—|NONE|CLEAR|GREEN|FALSE)$/i.test(text)) return null;
  if (/RED/i.test(text)) return "Red flag";
  if (/VSC|VIRTUAL/i.test(text)) return "VSC";
  if (/SAFETY|\bSC\b/i.test(text)) return "SC";
  return text;
}

function raceControlLaps(drivers: ComparisonDriver[]): TyreRaceControlLap[] {
  const byLap = new Map<number, Set<string>>();
  for (const driver of drivers) {
    for (const entry of driver.lap_history) {
      const lap = Number(entry.lap);
      if (!Number.isInteger(lap) || lap < 1) continue;
      const label = neutralizationLabel(entry.sc_status);
      if (!label) continue;
      const status = raceControlStatus(label);
      if (!status) continue;
      const statuses = byLap.get(lap) ?? new Set<string>();
      statuses.add(status);
      byLap.set(lap, statuses);
    }
  }
  return [...byLap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([lap, statuses]) => ({ lap, statuses: [...statuses] }));
}

function findPosition(
  entries: { name?: string; position?: number | string | null }[] | undefined,
  name: string,
) {
  return entries?.find((entry) => entry.name && driverMatches(entry.name, name))?.position;
}

function strategyRow(driver: ComparisonDriver, session: ComparisonSession): TyreStrategyRow {
  const laps = [
    ...new Map(
      driver.lap_history
        .filter((lap) => Number.isInteger(Number(lap.lap)) && Number(lap.lap) > 0)
        .map((lap) => [Number(lap.lap), lap]),
    ).values(),
  ].sort((a, b) => a.lap - b.lap);
  const stints: TyreStrategyStint[] = [];
  let current: TyreStrategyStint | null = null;
  let previousLap: number | null = null;
  const pitLaps: number[] = [];

  const finishStint = () => {
    if (current) stints.push(current);
    current = null;
  };

  for (const lap of laps) {
    const compound = String(lap.current_tyre_compound ?? "").trim();
    const lapNumber = Number(lap.lap);
    if (current && (lapNumber !== (previousLap ?? 0) + 1 || compound !== current.compound)) {
      finishStint();
    }
    if (!current) current = { startLap: lapNumber, endLap: lapNumber, compound };
    else current.endLap = lapNumber;
    if (isPitLap(lap)) {
      pitLaps.push(lapNumber);
      finishStint();
    }
    previousLap = lapNumber;
  }
  finishStint();

  const classification = findPosition(session.race_story?.classification, driver.name);
  const grid = findPosition(session.race_story?.starting_grid, driver.name);
  return {
    name: driver.name,
    team: driver.team,
    position: position(driver.position ?? classification),
    gridPosition: position(driver.grid_position ?? grid),
    lapsCompleted: laps.length,
    stints,
    pitLaps,
  };
}

export function tyreStrategyTimeline(session: ComparisonSession) {
  const telemetryDrivers = comparisonDrivers(session);
  const drivers = telemetryDrivers
    .map((driver) => strategyRow(driver, session))
    .sort(
      (a, b) =>
        (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
        b.lapsCompleted - a.lapsCompleted ||
        a.name.localeCompare(b.name),
    );
  const totalLaps = Math.max(
    0,
    ...telemetryDrivers.flatMap((driver) =>
      driver.lap_history
        .map((lap) => Number(lap.lap))
        .filter((lap) => Number.isInteger(lap) && lap > 0),
    ),
  );
  return { drivers, totalLaps, raceControlLaps: raceControlLaps(telemetryDrivers) };
}
