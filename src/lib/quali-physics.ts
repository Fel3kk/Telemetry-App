import {
  pointOnLine,
  type Point,
  type RecordedPositionTrace,
  type RecordedSpeedTrace,
  type ReplayDriver,
} from "./quali-simulation";
import { smoothRacingLine } from "./line-smooth";

export const PROFILE_VERSION = 8;
const G = 9.80665;
const COUNT = 120;
const MAX_CORNER_SPEED = 290 / 3.6;
const MIN_CORNER_SPEED = 65 / 3.6;
const SPEED_MAP_STOPS = [
  { at: 0, token: "speed-map-slow" },
  { at: 0.2, token: "speed-map-low" },
  { at: 0.45, token: "speed-map-medium" },
  { at: 0.7, token: "speed-map-fast" },
  { at: 0.9, token: "speed-map-high" },
  { at: 1, token: "speed-map-top" },
];
export type SpeedProfile = {
  version: number;
  lap: number;
  times: number[];
  speeds: number[];
  points: Point[];
  radii: number[];
  caps: number[];
  corners: number[];
  distance: number;
  source: "physics" | "telemetry";
};

// Physical circuit lengths; unlisted/modded layouts use an explicitly estimated scale.
const LENGTHS: Record<string, number> = {
  abu_dhabi: 5281,
  austria: 4318,
  baku: 6003,
  brazil: 4309,
  catalunya: 4657,
  hungaroring: 4381,
  jeddah: 6174,
  losail: 5419,
  madrid: 5474,
  melbourne: 5278,
  mexico: 4304,
  miami: 5412,
  monaco: 3337,
  monza: 5793,
  montreal: 4361,
  sakhir: 5412,
  shanghai: 5451,
  singapore: 4940,
  silverstone: 5891,
  spa: 7004,
  suzuka: 5807,
  texas: 5513,
  vegas: 6201,
  zandvoort: 4259,
};
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

/** Maps speed-only samples to normalized line progress by integrating distance. */
export function createRecordedSpeedTrace({
  timeSeconds,
  speedsKmph,
  lapSeconds,
  trackLengthM,
  lapNumber,
  sessionUid,
}: {
  timeSeconds: number[];
  speedsKmph: number[];
  lapSeconds: number;
  trackLengthM: number;
  lapNumber: number;
  sessionUid: string;
}): RecordedSpeedTrace | null {
  if (
    timeSeconds.length < 3 ||
    timeSeconds.length !== speedsKmph.length ||
    !Number.isFinite(lapSeconds) ||
    lapSeconds <= 0 ||
    !Number.isFinite(trackLengthM) ||
    trackLengthM < 1000 ||
    trackLengthM > 15000 ||
    !Number.isInteger(lapNumber) ||
    lapNumber < 1 ||
    !sessionUid
  ) {
    return null;
  }

  const firstTime = timeSeconds[0]!;
  const duration = timeSeconds.at(-1)! - firstTime;
  if (Math.abs(duration - lapSeconds) > Math.max(0.25, lapSeconds * 0.005)) return null;

  const cumulativeDistance = [0];
  for (let i = 0; i < timeSeconds.length; i++) {
    const time = timeSeconds[i]!;
    const speed = speedsKmph[i]!;
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(speed) ||
      speed < 0 ||
      speed > 420 ||
      (i > 0 && time <= timeSeconds[i - 1]!)
    ) {
      return null;
    }
    if (i > 0) {
      const elapsed = time - timeSeconds[i - 1]!;
      const distance = ((speed + speedsKmph[i - 1]!) / 2 / 3.6) * elapsed;
      cumulativeDistance.push(cumulativeDistance[i - 1]! + distance);
    }
  }

  const integratedDistance = cumulativeDistance.at(-1)!;
  if (integratedDistance < trackLengthM * 0.65 || integratedDistance > trackLengthM * 1.35) {
    return null;
  }

  const times = new Array<number>(COUNT + 1);
  const speeds = new Array<number>(COUNT);
  const timeScale = lapSeconds / duration;
  let segment = 0;
  for (let index = 0; index <= COUNT; index++) {
    if (index === COUNT) {
      times[index] = lapSeconds;
      continue;
    }
    if (index === 0) {
      times[index] = 0;
      speeds[index] = speedsKmph[0]!;
      continue;
    }

    const targetDistance = (integratedDistance * index) / COUNT;
    while (segment < timeSeconds.length - 2 && cumulativeDistance[segment + 1]! < targetDistance) {
      segment++;
    }
    while (
      segment < timeSeconds.length - 2 &&
      cumulativeDistance[segment + 1]! <= cumulativeDistance[segment]!
    ) {
      segment++;
    }
    const segmentDistance = cumulativeDistance[segment + 1]! - cumulativeDistance[segment]!;
    if (segmentDistance <= 0) return null;
    const fraction = clamp((targetDistance - cumulativeDistance[segment]!) / segmentDistance, 0, 1);
    const sampleTime =
      timeSeconds[segment]! + (timeSeconds[segment + 1]! - timeSeconds[segment]!) * fraction;
    times[index] = (sampleTime - firstTime) * timeScale;
    speeds[index] =
      speedsKmph[segment]! + (speedsKmph[segment + 1]! - speedsKmph[segment]!) * fraction;
  }

  if (times.some((time, index) => index > 0 && time <= times[index - 1]!)) return null;
  return { sessionUid, lapNumber, trackLengthM, times, speeds };
}

export function createRecordedPositionTrace({
  timeSeconds,
  lapDistanceM,
  lapSeconds,
  trackLengthM,
  lapNumber,
  sessionUid,
}: {
  timeSeconds: number[];
  lapDistanceM: number[];
  lapSeconds: number;
  trackLengthM: number;
  lapNumber: number;
  sessionUid: string;
}): RecordedPositionTrace | null {
  if (
    timeSeconds.length < 3 ||
    timeSeconds.length !== lapDistanceM.length ||
    !Number.isFinite(lapSeconds) ||
    lapSeconds <= 0 ||
    !Number.isFinite(trackLengthM) ||
    trackLengthM < 1000 ||
    trackLengthM > 15000 ||
    !Number.isInteger(lapNumber) ||
    lapNumber < 1 ||
    !sessionUid
  ) {
    return null;
  }

  const firstTime = timeSeconds[0]!;
  const duration = timeSeconds.at(-1)! - firstTime;
  if (Math.abs(duration - lapSeconds) > Math.max(0.25, lapSeconds * 0.005)) return null;
  if (
    timeSeconds.some(
      (time, index) => !Number.isFinite(time) || (index > 0 && time <= timeSeconds[index - 1]!),
    ) ||
    lapDistanceM.some(
      (distance, index) =>
        !Number.isFinite(distance) || (index > 0 && distance < lapDistanceM[index - 1]!),
    )
  ) {
    return null;
  }

  const startDistance = lapDistanceM[0]!;
  const lapDistance = lapDistanceM.at(-1)! - startDistance;
  if (lapDistance < trackLengthM * 0.65 || lapDistance > trackLengthM * 1.35) return null;

  const times = Array.from({ length: COUNT + 1 }, (_, index) => (lapSeconds * index) / COUNT);
  const progress = times.map((time, index) => {
    const sampleTime = firstTime + (duration * index) / COUNT;
    let sample = 0;
    while (sample < timeSeconds.length - 2 && timeSeconds[sample + 1]! < sampleTime) sample++;
    const segmentDuration = timeSeconds[sample + 1]! - timeSeconds[sample]!;
    const fraction = clamp((sampleTime - timeSeconds[sample]!) / segmentDuration, 0, 1);
    const distance =
      lapDistanceM[sample]! + (lapDistanceM[sample + 1]! - lapDistanceM[sample]!) * fraction;
    return clamp((distance - startDistance) / lapDistance, 0, 1);
  });

  return { sessionUid, lapNumber, trackLengthM, lapSeconds, times, progress };
}

export function progressAtRecordedPosition(trace: RecordedPositionTrace, elapsed: number): number {
  const time = clamp(elapsed, 0, trace.lapSeconds);
  let index = 0;
  while (index < trace.times.length - 2 && trace.times[index + 1]! <= time) index++;
  const duration = trace.times[index + 1]! - trace.times[index]!;
  const fraction = clamp((time - trace.times[index]!) / duration, 0, 1);
  return trace.progress[index]! + (trace.progress[index + 1]! - trace.progress[index]!) * fraction;
}

/** Analyze a derived curve only; never rewrite the shared calibrated line. */
export function estimateCornerRadii(line: Point[], distance: number): number[] {
  const denseCount = Math.max(600, Math.ceil(distance / 6));
  const dense = smoothRacingLine(
    Array.from({ length: denseCount }, (_, i) => pointOnLine(line, i / denseCount)),
    2,
    false,
  ).map((p) => ({ x: p.x, y: (p.y * 608) / 1080 }));
  const perimeter = dense.reduce((total, p, i) => {
    const next = dense[(i + 1) % denseCount];
    return total + Math.hypot(p.x - next.x, p.y - next.y);
  }, 0);
  if (perimeter < 1e-6) throw new Error("The racing line has no usable length.");
  const scale = distance / perimeter;
  return Array.from({ length: COUNT }, (_, i) => {
    const center = Math.round((i * denseCount) / COUNT) % denseCount;
    const b = dense[center];
    const estimates = [20, 40, 60]
      .map((window) => {
        const offset = Math.max(1, Math.round(window / (distance / denseCount)));
        const a = dense[(center + denseCount - offset) % denseCount];
        const c = dense[(center + offset) % denseCount];
        const ab = Math.hypot(b.x - a.x, b.y - a.y);
        const bc = Math.hypot(c.x - b.x, c.y - b.y);
        const ac = Math.hypot(c.x - a.x, c.y - a.y);
        const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
        return cross > 1e-10 ? ((ab * bc * ac) / (2 * cross)) * scale : 1e6;
      })
      .sort((a, b) => a - b);
    return estimates[1];
  });
}

/** Converts geometric bend severity into an estimate of the safe corner speed. */
export function cornerSpeedCap(radius: number, topSpeed: number): number {
  if (!Number.isFinite(radius) || radius <= 0 || radius > 1200) return topSpeed;
  const gripSpeed = Math.sqrt(2.35 * G * radius);
  const cornerStrength = clamp((1200 - radius) / 1050, 0, 1);
  const cornerReduction = 0.48 * cornerStrength ** 0.65;
  return clamp(
    gripSpeed * (1 - cornerReduction),
    MIN_CORNER_SPEED,
    Math.min(topSpeed, MAX_CORNER_SPEED),
  );
}

function findCorners(radii: number[], caps: number[]): number[] {
  const candidates = caps
    .map((cap, i) => ({ cap, i }))
    .filter(
      ({ cap, i }) =>
        radii[i] <= 1050 &&
        cap <= caps[(i + COUNT - 1) % COUNT] &&
        cap < caps[(i + 1) % COUNT] &&
        cap < 285 / 3.6,
    )
    .sort((a, b) => a.cap - b.cap);
  const corners: number[] = [];
  for (const { i } of candidates) {
    if (corners.every((j) => Math.min(Math.abs(i - j), COUNT - Math.abs(i - j)) >= 3))
      corners.push(i);
  }
  return corners.sort((a, b) => a - b);
}

/** Uses recorded lap speed when available; otherwise estimates it from geometry and dynamics. */
export function solveSpeedProfile(
  line: Point[],
  driver: ReplayDriver,
  track: string,
): SpeedProfile {
  if (
    line.length < 3 ||
    !line.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) ||
    !(driver.lap > 0)
  )
    throw new Error("A valid line and lap time are required.");
  const points = Array.from({ length: COUNT }, (_, i) => pointOnLine(line, i / COUNT));
  const metric = points.map((p) => ({ x: p.x, y: (p.y * 608) / 1080 }));
  const rawLengths = metric.map((p, i) =>
    Math.hypot(p.x - metric[(i + 1) % COUNT].x, p.y - metric[(i + 1) % COUNT].y),
  );
  const perimeter = rawLengths.reduce((a, b) => a + b, 0);
  if (perimeter < 1e-6) throw new Error("The racing line has no usable length.");
  const recordedTrace = driver.recordedSpeedTrace;
  if (
    recordedTrace &&
    (recordedTrace.times.length !== COUNT + 1 ||
      recordedTrace.speeds.length !== COUNT ||
      Math.abs(recordedTrace.times[0]!) > 1e-6 ||
      Math.abs(recordedTrace.times[COUNT]! - driver.lap) > 0.01 ||
      recordedTrace.times.some(
        (time, i) => !Number.isFinite(time) || (i > 0 && time <= recordedTrace.times[i - 1]!),
      ) ||
      recordedTrace.speeds.some((speed) => !Number.isFinite(speed) || speed < 0 || speed > 420) ||
      !Number.isFinite(recordedTrace.trackLengthM) ||
      recordedTrace.trackLengthM < 1000 ||
      recordedTrace.trackLengthM > 15000)
  ) {
    throw new Error("The recorded telemetry speed profile is invalid.");
  }
  const distance =
    recordedTrace?.trackLengthM ??
    LENGTHS[track.replace(/_reverse$/, "")] ??
    (driver.lap * 210) / 3.6;
  const scale = distance / perimeter;
  const lengths = rawLengths.map((n) => n * scale);
  const radii = estimateCornerRadii(line, distance);
  const recorded = recordedTrace ? Math.max(...recordedTrace.speeds) : driver.topSpeedKmph;
  let longestStraight = 0;
  let straightRun = 0;
  for (let i = 0; i < COUNT * 2; i++) {
    if (radii[i % COUNT] > 1200 && straightRun < distance) {
      straightRun += lengths[i % COUNT];
      longestStraight = Math.max(longestStraight, straightRun);
    } else {
      straightRun = 0;
    }
  }
  // Session peaks constrain the estimate; they do not measure speed at each corner.
  const topSpeed =
    (typeof recorded === "number" && Number.isFinite(recorded) && recorded >= 100 && recorded <= 420
      ? recorded
      : 315 + 30 * clamp(longestStraight / 1000, 0, 1)) / 3.6;
  const caps = radii.map((radius) => cornerSpeedCap(radius, topSpeed));
  const corners = findCorners(radii, caps);
  if (recordedTrace) {
    return {
      version: PROFILE_VERSION,
      lap: driver.lap,
      times: [...recordedTrace.times],
      speeds: [...recordedTrace.speeds],
      points,
      radii,
      caps: caps.map((n) => n * 3.6),
      corners,
      distance,
      source: "telemetry",
    };
  }
  const buildSpeeds = (cornerFactor: number) => {
    const velocity = caps.map((cap, i) =>
      radii[i] > 1200 ? topSpeed : clamp(cap * cornerFactor, MIN_CORNER_SPEED, topSpeed),
    );
    // The closed-loop envelope carries braking and acceleration smoothly over the start/finish.
    for (let pass = 0; pass < COUNT; pass++) {
      const previous = [...velocity];
      for (let i = COUNT - 1; i >= 0; i--) {
        const next = (i + 1) % COUNT;
        const braking = G * (2.8 + 3.2 * clamp(velocity[next] / (345 / 3.6), 0, 1));
        velocity[i] = Math.min(
          velocity[i],
          Math.sqrt(velocity[next] ** 2 + 2 * braking * lengths[i]),
        );
      }
      for (let i = 0; i < COUNT; i++) {
        const next = (i + 1) % COUNT;
        // Slower official laps may include gentler exits, not just slower apexes.
        const acceleration =
          G * Math.max(0.45, 1.35 * (1 - velocity[i] / (345 / 3.6))) * clamp(cornerFactor, 0.15, 1);
        velocity[next] = Math.min(
          velocity[next],
          Math.sqrt(velocity[i] ** 2 + 2 * acceleration * lengths[i]),
        );
      }
      if (velocity.every((v, i) => Math.abs(v - previous[i]) < 1e-6)) break;
    }
    return velocity;
  };
  const lapSeconds = (velocity: number[]) =>
    lengths.reduce(
      (sum, length, i) => sum + (2 * length) / (velocity[i] + velocity[(i + 1) % COUNT]),
      0,
    );
  let low = 0.02;
  let high = 8;
  let velocity = buildSpeeds(1);
  for (let iteration = 0; iteration < 48; iteration++) {
    const factor = (low + high) / 2;
    const candidate = buildSpeeds(factor);
    if (lapSeconds(candidate) > driver.lap) low = factor;
    else high = factor;
    velocity = candidate;
  }
  const segmentTimes = lengths.map(
    (length, i) => (2 * length) / (velocity[i] + velocity[(i + 1) % COUNT]),
  );
  const times = [0];
  for (const segmentTime of segmentTimes) times.push(times[times.length - 1] + segmentTime);
  const estimate = times[COUNT];
  if (Math.abs(estimate - driver.lap) > 0.05) {
    throw new Error(
      `The lap time cannot be matched without changing straight-line speed (physics estimate ${estimate.toFixed(2)}s, uploaded ${driver.lap.toFixed(2)}s). Check the racing line and lap time.`,
    );
  }
  times[COUNT] = driver.lap;
  const lap = driver.lap;
  const speeds = velocity.map((value) => value * 3.6);
  return {
    version: PROFILE_VERSION,
    lap,
    times,
    speeds,
    points,
    radii,
    caps: caps.map((n) => n * 3.6),
    corners,
    distance,
    source: "physics",
  };
}

export function progressAtTime(profile: SpeedProfile, elapsed: number): number {
  const t = clamp(elapsed, 0, profile.lap);
  let i = 0;
  while (i < COUNT - 1 && profile.times[i + 1] <= t) i++;
  const dt = profile.times[i + 1] - profile.times[i];
  const timeFraction = clamp((t - profile.times[i]) / dt, 0, 1);
  if (profile.source === "telemetry") {
    return t >= profile.lap ? 1 : (i + timeFraction) / COUNT;
  }
  const startSpeed = profile.speeds[i];
  const endSpeed = profile.speeds[(i + 1) % COUNT];
  const meanSpeed = (startSpeed + endSpeed) / 2;
  const distanceFraction =
    (startSpeed * timeFraction + 0.5 * (endSpeed - startSpeed) * timeFraction ** 2) / meanSpeed;
  return t >= profile.lap ? 1 : (i + clamp(distanceFraction, 0, 1)) / COUNT;
}

export function timeAtProgress(profile: SpeedProfile, progress: number): number {
  const p = clamp(progress, 0, 1) * COUNT;
  const i = Math.min(COUNT - 1, Math.floor(p));
  const distanceFraction = p - i;
  if (profile.source === "telemetry") {
    return profile.times[i] + (profile.times[i + 1] - profile.times[i]) * distanceFraction;
  }
  const startSpeed = profile.speeds[i];
  const endSpeed = profile.speeds[(i + 1) % COUNT];
  const meanSpeed = (startSpeed + endSpeed) / 2;
  const delta = endSpeed - startSpeed;
  const timeFraction =
    Math.abs(delta) < 1e-9
      ? distanceFraction
      : (2 * distanceFraction * meanSpeed) /
        (startSpeed +
          Math.sqrt(Math.max(0, startSpeed ** 2 + 2 * delta * distanceFraction * meanSpeed)));
  return profile.times[i] + (profile.times[i + 1] - profile.times[i]) * clamp(timeFraction, 0, 1);
}

/** Estimated speed shown beside each dot during playback and scrubbing. */
export function speedAtTime(profile: SpeedProfile, elapsed: number): number {
  if (profile.source === "telemetry") {
    const time = clamp(elapsed, 0, profile.lap);
    if (time >= profile.lap) return profile.speeds[0]!;
    let index = 0;
    while (index < COUNT - 1 && profile.times[index + 1]! <= time) index++;
    const fraction = clamp(
      (time - profile.times[index]!) / (profile.times[index + 1]! - profile.times[index]!),
      0,
      1,
    );
    const start = profile.speeds[index]!;
    const end = profile.speeds[(index + 1) % COUNT]!;
    return start + (end - start) * fraction;
  }
  const progress = progressAtTime(profile, elapsed) * COUNT;
  const index = Math.min(COUNT - 1, Math.floor(progress));
  const fraction = progress - index;
  const start = profile.speeds[index];
  const end = profile.speeds[(index + 1) % COUNT];
  return start + (end - start) * fraction;
}

/** Positive means the player reaches the same track point later than the rival. */
export function liveDelta(elapsed: number, player: SpeedProfile, rival: SpeedProfile): number {
  const progress = Math.min(progressAtTime(player, elapsed), progressAtTime(rival, elapsed));
  return timeAtProgress(player, progress) - timeAtProgress(rival, progress);
}

function timeAtLoopedProgress(profile: SpeedProfile, progress: number): number {
  const laps = Math.floor(progress);
  return laps * profile.lap + timeAtProgress(profile, progress - laps);
}

export type CornerTimeDelta = { corner: number; deltaSeconds: number };

/** Positive deltas mean the player takes longer than the rival through a curved section. */
export function cornerTimeDeltas(player: SpeedProfile, rival: SpeedProfile): CornerTimeDelta[] {
  const corners = player.corners;
  if (
    !corners.length ||
    player.radii.length !== COUNT ||
    rival.radii.length !== COUNT ||
    player.distance <= 0 ||
    rival.distance <= 0
  ) {
    return [];
  }
  const maxSteps = Math.max(
    2,
    Math.min(Math.floor(COUNT / 6), Math.ceil(500 / (player.distance / COUNT))),
  );
  return corners.map((corner, index) => {
    const radius = player.radii[corner]!;
    const threshold = Math.min(1200, Math.max(radius + 120, radius * 1.6));
    const previousCorner = corners[(index + corners.length - 1) % corners.length]!;
    const nextCorner = corners[(index + 1) % corners.length]!;
    const maxBack =
      corners.length === 1
        ? maxSteps
        : Math.max(1, Math.floor(((corner - previousCorner + COUNT) % COUNT) / 2));
    const maxForward =
      corners.length === 1
        ? maxSteps
        : Math.max(1, Math.floor(((nextCorner - corner + COUNT) % COUNT) / 2));
    let before = 0;
    while (
      before < Math.min(maxSteps, maxBack) &&
      player.radii[(corner - before - 1 + COUNT) % COUNT]! <= threshold
    ) {
      before++;
    }
    let after = 0;
    while (
      after < Math.min(maxSteps, maxForward) &&
      player.radii[(corner + after + 1) % COUNT]! <= threshold
    ) {
      after++;
    }

    const entryProgress = (corner - before) / COUNT;
    const exitProgress = (corner + after + 1) / COUNT;
    const playerDuration =
      timeAtLoopedProgress(player, exitProgress) - timeAtLoopedProgress(player, entryProgress);
    const rivalDuration =
      timeAtLoopedProgress(rival, exitProgress) - timeAtLoopedProgress(rival, entryProgress);
    return { corner, deltaSeconds: playerDuration - rivalDuration };
  });
}

export function relativeSpeedMapColor(speed: number, min: number, max: number): string {
  const range = max - min;
  const relativeSpeed = range > 0 ? clamp((speed - min) / range, 0, 1) : 0.25;
  const upperIndex = SPEED_MAP_STOPS.findIndex((stop) => stop.at >= relativeSpeed);
  const upper = SPEED_MAP_STOPS[upperIndex < 0 ? SPEED_MAP_STOPS.length - 1 : upperIndex];
  const lower = SPEED_MAP_STOPS[Math.max(0, upperIndex - 1)];
  const progress = upper.at === lower.at ? 1 : (relativeSpeed - lower.at) / (upper.at - lower.at);
  return `color-mix(in oklch, var(--${lower.token}) ${((1 - progress) * 100).toFixed(2)}%, var(--${upper.token}))`;
}

export function simulationFingerprint(
  track: string,
  session: string,
  line: Point[],
  drivers: ReplayDriver[],
): string {
  const text = JSON.stringify([
    PROFILE_VERSION,
    line,
    drivers.map((d) => [
      d.name,
      d.lap,
      d.sectors,
      d.topSpeedKmph,
      d.speedSource,
      d.recordedSpeedTrace,
      d.recordedPositionTrace,
    ]),
  ]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${track}:${session}:${(hash >>> 0).toString(16)}`;
}
