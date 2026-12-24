export type LapOvertakeEvent = { lap: number; opponent: string };
export type LapOvertakeSummary = {
  made: LapOvertakeEvent[];
  suffered: LapOvertakeEvent[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function collapseOvertakeEvents(events: unknown): LapOvertakeEvent[] {
  if (!Array.isArray(events)) return [];
  const unique = new Map<string, LapOvertakeEvent>();
  for (const event of events) {
    if (!isRecord(event)) continue;
    const lap = Number(event.lap);
    if (!Number.isFinite(lap)) continue;
    if (typeof event.opponent !== "string" || !event.opponent.trim()) continue;
    const opponent = event.opponent.trim();
    const key = `${lap}\u0000${opponent.toLowerCase()}`;
    if (!unique.has(key)) unique.set(key, { lap, opponent });
  }
  return [...unique.values()];
}

export function raceOvertakeEventsFor(story: unknown): LapOvertakeSummary {
  if (!isRecord(story)) return { made: [], suffered: [] };
  return {
    made: collapseOvertakeEvents(story.overtakes_made),
    suffered: collapseOvertakeEvents(story.overtakes_suffered),
  };
}

export function lapOvertakesFor(story: unknown, lapNumber: number): LapOvertakeSummary {
  const events = raceOvertakeEventsFor(story);
  return {
    made: events.made.filter((event) => event.lap === lapNumber),
    suffered: events.suffered.filter((event) => event.lap === lapNumber),
  };
}
