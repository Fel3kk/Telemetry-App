// Pure geometry + model helpers for the ERS Map editor.
// Positions along the lap are "progress" values in [0, 1) measured by
// arc length along the calibrated racing line, starting at the S/F point.
import type { Point } from "./quali-simulation";

export type ErsMode = "race" | "quali";
export type ErsColor = { id: string; name: string; color: string };
export type ErsSegment = { id: string; colorId: string; start: number; end: number };
export type ErsTrackNote = { id: string; progress: number; text: string };
export type ErsSlotMeta = { id: string; name: string };
export type ErsThrottleSegment = {
  throttlePercent: number;
  start: number;
  end: number;
};

export function ersModePresentation(mode: number): ErsColor {
  const styles: Record<number, ErsColor> = {
    0: { id: "telemetry-ers-mode-0", name: "None", color: "#a3a3a3" },
    1: { id: "telemetry-ers-mode-1", name: "Medium", color: "#ffd60a" },
    2: { id: "telemetry-ers-mode-2", name: "Hotlap", color: "#a855f7" },
    3: { id: "telemetry-ers-mode-3", name: "Boost", color: "#ff2d55" },
  };
  return styles[mode] ?? { id: `telemetry-ers-mode-${mode}`, name: `Mode ${mode}`, color: "#a855f7" };
}

export function isDefaultErsModeName(mode: number, name: string): boolean {
  const previousNames: Record<number, string> = {
    0: "None · Mode 0",
    1: "Medium · Mode 1",
    2: "Mode 2",
    3: "Boost · Mode 3",
  };
  return name === ersModePresentation(mode).name || name === `Mode ${mode}` || name === previousNames[mode];
}

export function ersTelemetrySlotId(
  mode: ErsMode,
  sessionId: string,
  driverIndex: number,
  lapNumber: number,
): string {
  const safeSessionId = sessionId.replace(/[^a-z0-9_-]/gi, "");
  if (
    !safeSessionId ||
    !Number.isInteger(driverIndex) ||
    driverIndex < 0 ||
    !Number.isInteger(lapNumber) ||
    lapNumber < 1
  ) {
    throw new Error("The telemetry source does not have a valid session, driver, or lap.");
  }
  return `telemetry-${mode}-${safeSessionId}-d${driverIndex}-l${lapNumber}`;
}

const ASPECT = 608 / 1080;

/** A scroll gesture must never paint a new section. */
export function isMapTap(start: Point, end: Point): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= 10;
}

function lengths(points: Point[]): number[] {
  const closed = [...points, points[0]];
  return closed.slice(1).map((p, i) => Math.hypot(p.x - closed[i].x, (p.y - closed[i].y) * ASPECT));
}

export function wrap(value: number): number {
  const v = value % 1;
  return v < 0 ? v + 1 : v;
}

/** Fraction of the lap a segment covers, including wraparound past S/F. */
export function segmentSpan(start: number, end: number): number {
  if (start === 0 && end === 1) return 1;
  const s = wrap(start);
  const e = wrap(end);
  return e >= s ? e - s : 1 - s + e;
}

export type ErsModeSegment = { mode: number; start: number; end: number };

function telemetryValueSegmentsFromTelemetry({
  timeSeconds,
  speedsKmph,
  values,
  lapTimeSeconds,
  trackLengthM,
  valueName,
  isValidValue,
  bins = 600,
}: {
  timeSeconds: number[];
  speedsKmph: number[];
  values: number[];
  lapTimeSeconds: number;
  trackLengthM: number;
  valueName: string;
  isValidValue: (value: number) => boolean;
  bins?: number;
}): { value: number; start: number; end: number }[] {
  if (
    timeSeconds.length < 3 ||
    timeSeconds.length !== speedsKmph.length ||
    timeSeconds.length !== values.length ||
    !Number.isFinite(lapTimeSeconds) ||
    lapTimeSeconds <= 0 ||
    !Number.isFinite(trackLengthM) ||
    trackLengthM < 1000 ||
    trackLengthM > 15000
  ) {
    throw new Error(`This lap does not contain enough compatible ${valueName} telemetry.`);
  }

  const firstTime = timeSeconds[0]!;
  const duration = timeSeconds.at(-1)! - firstTime;
  if (Math.abs(duration - lapTimeSeconds) > Math.max(0.25, lapTimeSeconds * 0.005)) {
    throw new Error(`The ${valueName} samples do not cover the selected lap.`);
  }

  const cumulativeDistance = [0];
  for (let i = 0; i < timeSeconds.length; i++) {
    const time = timeSeconds[i]!;
    const speed = speedsKmph[i]!;
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(speed) ||
      speed < 0 ||
      speed > 420 ||
      !isValidValue(values[i]!) ||
      (i > 0 && time < timeSeconds[i - 1]!)
    ) {
      throw new Error(`The selected lap has invalid speed, timing, or ${valueName} samples.`);
    }
    if (i > 0) {
      const elapsed = time - timeSeconds[i - 1]!;
      cumulativeDistance.push(
        cumulativeDistance[i - 1]! +
          ((speed + speedsKmph[i - 1]!) / 2 / 3.6) * elapsed,
      );
    }
  }

  const integratedDistance = cumulativeDistance.at(-1)!;
  if (
    integratedDistance < trackLengthM * 0.65 ||
    integratedDistance > trackLengthM * 1.35
  ) {
    throw new Error("The selected telemetry distance does not match this track.");
  }

  const sampledValues = new Array<number>(bins);
  let sample = 0;
  for (let bin = 0; bin < bins; bin++) {
    const targetDistance = ((bin + 0.5) / bins) * integratedDistance;
    while (
      sample < cumulativeDistance.length - 2 &&
      cumulativeDistance[sample + 1]! <= targetDistance
    ) {
      sample++;
    }
    sampledValues[bin] = values[sample]!;
  }

  const runs: { value: number; first: number; afterLast: number }[] = [];
  for (let bin = 0; bin < bins; bin++) {
    const previous = runs[runs.length - 1];
    if (previous?.value === sampledValues[bin]) previous.afterLast = bin + 1;
    else runs.push({ value: sampledValues[bin]!, first: bin, afterLast: bin + 1 });
  }

  if (runs.length === 1) return [{ value: runs[0]!.value, start: 0, end: 1 }];

  const first = runs[0]!;
  const last = runs[runs.length - 1]!;
  if (first.value === last.value) {
    return [
      ...runs.slice(1, -1).map(({ value, first: from, afterLast }) => ({
        value,
        start: from / bins,
        end: afterLast / bins,
      })),
      { value: first.value, start: last.first / bins, end: first.afterLast / bins },
    ];
  }
  return runs.map(({ value, first: from, afterLast }) => ({
    value,
    start: from / bins,
    end: afterLast / bins,
  }));
}

/** Map sampled ERS mode codes to lap progress using integrated speed, not GPS coordinates. */
export function ersSegmentsFromTelemetry({
  timeSeconds,
  speedsKmph,
  modes,
  lapTimeSeconds,
  trackLengthM,
}: {
  timeSeconds: number[];
  speedsKmph: number[];
  modes: number[];
  lapTimeSeconds: number;
  trackLengthM: number;
}): ErsModeSegment[] {
  return telemetryValueSegmentsFromTelemetry({
    timeSeconds,
    speedsKmph,
    values: modes,
    lapTimeSeconds,
    trackLengthM,
    valueName: "ERS",
    isValidValue: (value) => Number.isInteger(value) && value >= 0 && value <= 3,
  }).map(({ value: mode, start, end }) => ({ mode, start, end }));
}

export function throttleLiftSegmentsFromTelemetry({
  timeSeconds,
  speedsKmph,
  throttlePercent,
  lapTimeSeconds,
  trackLengthM,
}: {
  timeSeconds: number[];
  speedsKmph: number[];
  throttlePercent: number[];
  lapTimeSeconds: number;
  trackLengthM: number;
}): ErsThrottleSegment[] {
  if (throttlePercent.some((throttle) => !Number.isFinite(throttle) || throttle < 0 || throttle > 100)) {
    throw new Error("The selected lap has invalid throttle samples.");
  }

  return telemetryValueSegmentsFromTelemetry({
    timeSeconds,
    speedsKmph,
    values: throttlePercent.map((throttle) => Math.min(99, Math.round(throttle / 5) * 5)),
    lapTimeSeconds,
    trackLengthM,
    valueName: "throttle",
    isValidValue: (value) => Number.isInteger(value) && value >= 0 && value <= 99,
    bins: 240,
  })
    .map(({ value: throttlePercent, start, end }) => ({ throttlePercent, start, end }));
}

export function throttleGradientColor(throttlePercent: number): string {
  const value = Math.max(0, Math.min(99, throttlePercent));
  const [start, end, progress] =
    value <= 50
      ? [[0, 229, 255], [255, 230, 0], value / 50] as const
      : [[255, 230, 0], [255, 23, 68], (value - 50) / 49] as const;
  const channels = start.map((channel, index) =>
    Math.round(channel + (end[index]! - channel) * progress),
  );
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** Snap a tapped point onto the closed line; returns its lap progress and distance (map-width units). */
export function projectOnLine(points: Point[], p: Point): { progress: number; distance: number } {
  if (points.length < 2) return { progress: 0, distance: Infinity };
  const closed = [...points, points[0]];
  const segs = lengths(points);
  const total = segs.reduce((a, b) => a + b, 0) || 1;
  let best = { progress: 0, distance: Infinity };
  let run = 0;
  for (let i = 0; i < segs.length; i++) {
    const a = closed[i];
    const b = closed[i + 1];
    const dx = b.x - a.x;
    const dy = (b.y - a.y) * ASPECT;
    const px = p.x - a.x;
    const py = (p.y - a.y) * ASPECT;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
    const d = Math.hypot(px - t * dx, py - t * dy);
    if (d < best.distance) best = { progress: wrap((run + t * segs[i]) / total), distance: d };
    run += segs[i];
  }
  return best;
}

function pointAt(points: Point[], segs: number[], total: number, progress: number): { point: Point; index: number } {
  const closed = [...points, points[0]];
  let distance = wrap(progress) * total;
  for (let i = 0; i < segs.length; i++) {
    if (distance <= segs[i] || i === segs.length - 1) {
      const f = segs[i] > 0 ? Math.min(1, distance / segs[i]) : 0;
      return { point: { x: closed[i].x + (closed[i + 1].x - closed[i].x) * f, y: closed[i].y + (closed[i + 1].y - closed[i].y) * f }, index: i };
    }
    distance -= segs[i];
  }
  return { point: points[0], index: 0 };
}

/** Polyline following the racing line from start to end (driving direction, wraps past S/F). */
export function sliceLine(points: Point[], start: number, end: number): Point[] {
  if (points.length < 2) return [];
  const segs = lengths(points);
  const total = segs.reduce((a, b) => a + b, 0) || 1;
  const span = segmentSpan(start, end);
  const a = pointAt(points, segs, total, start);
  const out: Point[] = [a.point];
  if (span <= 0) return out;
  let traveled = 0;
  let index = a.index;
  const startDist = wrap(start) * total;
  // distance from start position to the end of its own segment
  let cumulative = segs.slice(0, index + 1).reduce((x, y) => x + y, 0);
  let toVertex = cumulative - startDist;
  const goal = span * total;
  const n = points.length;
  let guard = 0;
  while (traveled + toVertex < goal && guard++ < n + 2) {
    traveled += toVertex;
    index = (index + 1) % n;
    out.push(points[index]);
    toVertex = segs[index];
  }
  out.push(pointAt(points, segs, total, wrap(start + span)).point);
  return out;
}

export function pointAtProgress(points: Point[], progress: number): Point {
  if (points.length < 2) return points[0] ?? { x: 0.5, y: 0.5 };
  const segs = lengths(points);
  const total = segs.reduce((a, b) => a + b, 0) || 1;
  return pointAt(points, segs, total, progress).point;
}

/**
 * Share of the lap painted per colour. Later segments paint over earlier ones,
 * matching how they are drawn. Unpainted share is returned under "".
 */
export function coverage(segments: ErsSegment[], bins = 1000): Record<string, number> {
  const owner: string[] = new Array(bins).fill("");
  for (const seg of segments) {
    const span = segmentSpan(seg.start, seg.end);
    const first = Math.round(wrap(seg.start) * bins);
    const count = Math.round(span * bins);
    for (let k = 0; k < count; k++) owner[(first + k) % bins] = seg.colorId;
  }
  const out: Record<string, number> = {};
  for (const id of owner) out[id] = (out[id] ?? 0) + 1 / bins;
  return out;
}

/** Segments ordered by where they start on the lap (from S/F). */
export function lapOrder(segments: ErsSegment[]): ErsSegment[] {
  return [...segments].sort((a, b) => wrap(a.start) - wrap(b.start));
}

export function nudge(value: number, delta: number): number {
  return Math.round(wrap(value + delta) * 10000) / 10000;
}

// ---- Storage keys (track-based, so maps carry across every season) ----
export const ersKeys = {
  palette: "f1.ers.palette.v1",
  slots: (slug: string, mode: ErsMode) => `f1.ers.slots.v1.${slug}.${mode}`,
  activeSlot: (slug: string, mode: ErsMode) => `f1.ers.active.v1.${slug}.${mode}`,
  map: (slug: string, mode: ErsMode, slotId: string) => `f1.ers.maps.v1.${slug}.${mode}.${slotId}`,
  notes: (slug: string, mode: ErsMode, slotId: string) => `f1.ers.notes.v1.${slug}.${mode}.${slotId}`,
};

export function isValidSegment(s: unknown): s is ErsSegment {
  const v = s as ErsSegment;
  return !!v && typeof v.id === "string" && typeof v.colorId === "string" && Number.isFinite(v.start) && Number.isFinite(v.end) && v.start >= 0 && v.start <= 1 && v.end >= 0 && v.end <= 1;
}

export function isValidTrackNote(note: unknown): note is ErsTrackNote {
  const value = note as ErsTrackNote;
  return !!value
    && typeof value.id === "string"
    && Number.isFinite(value.progress)
    && value.progress >= 0
    && value.progress <= 1
    && typeof value.text === "string"
    && value.text.trim().length > 0
    && value.text.length <= 240;
}
