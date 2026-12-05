import { canonicalTeam, normalizeDriver } from "./driver-identity";

export type DamageChange = {
  part: string;
  from: number | null;
  to: number | null;
  delta: number | null;
  fault: boolean;
};

export type RaceIncident = {
  id: string;
  kind: "warning" | "penalty" | "collision" | "mechanical";
  lap: number | null;
  time: string | number | null;
  title: string;
  description: string;
  driver: string;
  rival: string;
  damage: DamageChange[];
  lapTimeImpactMs: number | null;
  comparisonLap: number | null;
};

export type OvertakeTimelineItem = {
  id: string;
  direction: "made" | "lost";
  lap: number | null;
  time: string | number | null;
  opponent: string;
  team: string;
  location: "pit" | "track" | "unknown";
};

function entries(value: unknown): any[] {
  return Array.isArray(value) ? value.filter((entry) => entry && typeof entry === "object") : [];
}

function numberAt(source: any, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = Number(source?.[key]);
    if (source?.[key] !== null && source?.[key] !== "" && Number.isFinite(value)) return value;
  }
  return null;
}

function textAt(source: any, ...keys: string[]): string {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== null && value !== undefined && String(value).trim()) return String(value).trim();
  }
  return "";
}

function eventLap(event: any): number | null {
  return numberAt(event, "lap", "lap_number", "lap-number", "current_lap_num", "current-lap-num");
}

function eventTime(event: any): string | number | null {
  for (const key of ["time", "timestamp", "session_time", "session-time"]) {
    const value = event?.[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

function eventDescription(event: any): string {
  return textAt(event, "description", "reason", "penalty", "warning", "event_type", "event-type", "infringement_type", "infringement-type", "penalty_type", "penalty-type", "type");
}

function lapTimeMs(lap: any): number | null {
  const direct = numberAt(lap, "lap_time_ms", "lap-time-in-ms", "lap_time_in_ms", "ms");
  if (direct != null && direct > 0) return direct;
  const text = textAt(lap, "lap_time", "lap_time_str", "lap-time-str");
  const match = text.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  return ((match[1] ? Number(match[1]) * 60 : 0) + Number(match[2])) * 1000;
}

function damageChanges(laps: any[]): Map<number, DamageChange[]> {
  const changes = new Map<number, DamageChange[]>();
  let previous: Record<string, unknown> = {};
  for (const lap of [...laps].sort((a, b) => (numberAt(a, "lap", "lap_number", "lap-number") ?? 0) - (numberAt(b, "lap", "lap_number", "lap-number") ?? 0))) {
    const lapNumber = numberAt(lap, "lap", "lap_number", "lap-number");
    const damage = lap?.damage && typeof lap.damage === "object" ? lap.damage as Record<string, unknown> : {};
    const currentChanges: DamageChange[] = [];
    for (const [part, rawValue] of Object.entries(damage)) {
      if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
        const oldValue = typeof previous[part] === "number" ? Number(previous[part]) : 0;
        if (rawValue > oldValue) currentChanges.push({ part, from: oldValue, to: rawValue, delta: rawValue - oldValue, fault: false });
      } else if (rawValue === true && previous[part] !== true) {
        currentChanges.push({ part, from: null, to: null, delta: null, fault: true });
      }
    }
    if (Array.isArray(lap?.faults)) {
      for (const rawFault of lap.faults) {
        const part = String(rawFault);
        if (part && !currentChanges.some((change) => change.part === part)) currentChanges.push({ part, from: null, to: null, delta: null, fault: true });
      }
    }
    if (lapNumber != null && currentChanges.length) changes.set(lapNumber, currentChanges);
    previous = { ...damage };
  }
  return changes;
}

function paceImpact(laps: any[], lapNumber: number | null): { impact: number | null; comparisonLap: number | null } {
  if (lapNumber == null) return { impact: null, comparisonLap: null };
  const ordered = [...laps].sort((a, b) => (numberAt(a, "lap", "lap_number", "lap-number") ?? 0) - (numberAt(b, "lap", "lap_number", "lap-number") ?? 0));
  const index = ordered.findIndex((lap) => numberAt(lap, "lap", "lap_number", "lap-number") === lapNumber);
  if (index < 0) return { impact: null, comparisonLap: null };
  const currentMs = lapTimeMs(ordered[index]);
  if (currentMs == null) return { impact: null, comparisonLap: null };
  for (let previousIndex = index - 1; previousIndex >= 0; previousIndex -= 1) {
    const previousMs = lapTimeMs(ordered[previousIndex]);
    if (previousMs != null) {
      return {
        impact: currentMs - previousMs,
        comparisonLap: numberAt(ordered[previousIndex], "lap", "lap_number", "lap-number"),
      };
    }
  }
  return { impact: null, comparisonLap: null };
}

const INCIDENT_TITLES: Record<RaceIncident["kind"], string> = {
  warning: "Stewards warning",
  penalty: "Penalty",
  collision: "Collision",
  mechanical: "Mechanical / damage",
};

export function buildIncidentTimeline(story: any, lapHistory: unknown): RaceIncident[] {
  const laps = entries(lapHistory);
  const changesByLap = damageChanges(laps);
  const incidents: RaceIncident[] = [];
  const seen = new Set<string>();

  const add = (event: any, kind: RaceIncident["kind"], index: number) => {
    const lap = eventLap(event);
    const time = eventTime(event);
    const driver = normalizeDriver(textAt(event, "driver", "driver_name", "driver-name", "name"));
    const rival = normalizeDriver(textAt(event, "rival", "other_driver_name", "other-driver-name", "overtaken_driver_name", "overtaken-driver-name"));
    const description = eventDescription(event) || (rival ? `Incident with ${rival}` : "Recorded race incident");
    const key = JSON.stringify([kind, lap, time, driver, rival, description]);
    if (seen.has(key)) return;
    seen.add(key);
    const pace = paceImpact(laps, lap);
    incidents.push({
      id: `${kind}-${lap ?? "none"}-${index}`,
      kind,
      lap,
      time,
      title: INCIDENT_TITLES[kind],
      description,
      driver,
      rival,
      damage: lap == null ? [] : changesByLap.get(lap) ?? [],
      lapTimeImpactMs: pace.impact,
      comparisonLap: pace.comparisonLap,
    });
  };

  const addAll = (value: unknown, kind: RaceIncident["kind"]) => entries(value).forEach((event, index) => add(event, kind, incidents.length + index));
  entries(story?.stewards).forEach((event, index) => {
    const description = eventDescription(event);
    add(event, /penalt|drive.through|stop.go/i.test(description) ? "penalty" : "warning", index);
  });
  addAll(story?.warnings, "warning");
  addAll(story?.track_limit_warnings, "warning");
  addAll(story?.["track-limit-warnings"], "warning");
  addAll(story?.penalties, "penalty");
  addAll(story?.collisions, "collision");
  addAll(story?.contacts, "collision");
  addAll(story?.incidents, "collision");
  addAll(story?.mechanical_faults, "mechanical");
  addAll(story?.mechanical, "mechanical");
  addAll(story?.faults, "mechanical");

  for (const [lap, damage] of changesByLap) {
    const explicit = incidents.some((incident) => incident.kind === "mechanical" && incident.lap === lap);
    if (!explicit) add({ lap, description: "New damage or a mechanical fault recorded" }, "mechanical", incidents.length);
  }

  return incidents.sort((a, b) => {
    const lapDifference = (a.lap ?? Number.MAX_SAFE_INTEGER) - (b.lap ?? Number.MAX_SAFE_INTEGER);
    if (lapDifference !== 0) return lapDifference;
    const aTime = typeof a.time === "number" ? a.time : Number.MAX_SAFE_INTEGER;
    const bTime = typeof b.time === "number" ? b.time : Number.MAX_SAFE_INTEGER;
    return aTime - bTime || a.kind.localeCompare(b.kind) || a.description.localeCompare(b.description);
  });
}

function overtakeLocation(event: any, lap: any): OvertakeTimelineItem["location"] {
  const explicit = event?.pit_lane ?? event?.["pit-lane"] ?? event?.in_pit ?? event?.["in-pit"];
  const location = textAt(event, "location", "overtake_location", "overtake-location").toLowerCase();
  if (explicit === true || explicit === 1 || /pit/.test(location)) return "pit";
  if (explicit === false || explicit === 0 || /track|ontrack|on.track/.test(location)) return "track";
  const pitStatus = numberAt(lap, "pit_status", "pit-status");
  if (pitStatus != null && pitStatus > 0) return "pit";
  return "unknown";
}

export function buildOvertakeTimeline(story: any, lapHistory: unknown): OvertakeTimelineItem[] {
  const laps = entries(lapHistory);
  const teams = new Map<string, string>();
  for (const entry of [...entries(story?.classification), ...entries(story?.starting_grid)]) {
    const name = normalizeDriver(textAt(entry, "name", "driver_name", "driver-name"));
    const team = canonicalTeam(entry?.team);
    if (name && team && team.toLowerCase() !== "unassigned") teams.set(name, team);
  }
  const output: OvertakeTimelineItem[] = [];
  const addAll = (value: unknown, direction: OvertakeTimelineItem["direction"]) => {
    entries(value).forEach((event, index) => {
      const lap = eventLap(event);
      const opponent = normalizeDriver(textAt(event, "opponent", "rival", direction === "made" ? "overtaken_driver_name" : "overtaking_driver_name", direction === "made" ? "overtaken-driver-name" : "overtaking-driver-name"));
      const sameLap = lap == null ? undefined : laps.find((entry) => numberAt(entry, "lap", "lap_number", "lap-number") === lap);
      output.push({
        id: `${direction}-${lap ?? "none"}-${index}`,
        direction,
        lap,
        time: eventTime(event),
        opponent,
        team: teams.get(opponent) ?? "",
        location: overtakeLocation(event, sameLap),
      });
    });
  };
  addAll(story?.overtakes_made, "made");
  addAll(story?.overtakes_suffered, "lost");
  return output.sort((a, b) => (a.lap ?? Number.MAX_SAFE_INTEGER) - (b.lap ?? Number.MAX_SAFE_INTEGER) || (typeof a.time === "number" ? a.time : Number.MAX_SAFE_INTEGER) - (typeof b.time === "number" ? b.time : Number.MAX_SAFE_INTEGER) || a.direction.localeCompare(b.direction));
}
