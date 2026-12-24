import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Pencil, Check, Undo2, X, Thermometer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { getActiveCareer } from "@/lib/career";
import { trackMapUrl, trackMapFallbackUrl, trackSlug } from "@/lib/f1-shell";
import { driverMatches, normalizeDriver } from "@/lib/driver-identity";
import { decodePngtLap, readPngtArchive } from "@/lib/pngt-telemetry";
import {
  replayPair,
  pointOnLine,
  trailOnLine,
  type Point,
  type QualiResult,
  type RecordedPositionTrace,
  type RecordedSpeedTrace,
  type ReplayDriver,
} from "@/lib/quali-simulation";
import { RacingLineActions } from "./RacingLineActions";
import { resolveRacingLine, sharedRacingLine } from "@/lib/racing-lines";
import { loadTrackData, saveTrackData } from "@/lib/track-cloud";
import {
  liveDelta,
  cornerTimeDeltas,
  createRecordedPositionTrace,
  createRecordedSpeedTrace,
  progressAtRecordedPosition,
  progressAtTime,
  relativeSpeedMapColor,
  simulationFingerprint,
} from "@/lib/quali-physics";
import { getSolvedSimulation, type SolvedSimulation } from "@/lib/quali-cache";

type QualiSession = {
  id: string;
  driver_name: string;
  track_name: string;
  category: string;
  session_type: string;
  results: QualiResult[];
};
const format = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;
const mapPointAt = (svg: SVGSVGElement, clientX: number, clientY: number): Point => {
  const box = svg.getBoundingClientRect();
  return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
};

function recordedTracesForDriver(
  archive: ReturnType<typeof readPngtArchive>,
  driverName: string,
  lapSeconds: number,
): { speed: RecordedSpeedTrace | null; position: RecordedPositionTrace | null } | null {
  const availableDrivers = archive.drivers.filter(
    (driver) => driver.driver_index === archive.playerIndex || driver.is_telemetry_public,
  );
  const exactMatches = availableDrivers.filter(
    (driver) => normalizeDriver(driver.name) === normalizeDriver(driverName),
  );
  const matches = availableDrivers.filter((driver) => driverMatches(driver.name, driverName));
  const driver =
    exactMatches.length === 1
      ? exactMatches[0]
      : exactMatches.length > 1
        ? undefined
        : matches.length === 1
          ? matches[0]
          : undefined;
  if (!driver) return null;

  const lap = driver.laps
    .filter((entry) => entry.valid)
    .sort(
      (a, b) =>
        Math.abs(a.lap_time_ms / 1000 - lapSeconds) - Math.abs(b.lap_time_ms / 1000 - lapSeconds),
    )[0];
  if (!lap || Math.abs(lap.lap_time_ms / 1000 - lapSeconds) > 0.25) return null;

  const telemetry = decodePngtLap(archive, driver.driver_index, lap.lap_number);
  return {
    speed: createRecordedSpeedTrace({
      timeSeconds: telemetry.timeSeconds,
      speedsKmph: telemetry.speed,
      lapSeconds,
      trackLengthM: archive.trackLengthM,
      lapNumber: lap.lap_number,
      sessionUid: archive.sessionUid,
    }),
    position: createRecordedPositionTrace({
      timeSeconds: telemetry.timeSeconds,
      lapDistanceM: telemetry.lapDistanceM ?? [],
      lapSeconds,
      trackLengthM: archive.trackLengthM,
      lapNumber: lap.lap_number,
      sessionUid: archive.sessionUid,
    }),
  };
}

export function QualifyingSimulation({
  season,
  track,
  cat,
}: {
  season: number;
  track: string;
  cat?: string;
}) {
  const [sessions, setSessions] = useState<QualiSession[]>([]);
  const [selected, setSelected] = useState("");
  const [status, setStatus] = useState("Loading qualifying sessions…");
  const [recordedSpeeds, setRecordedSpeeds] = useState<{
    sessionId: string;
    player: { speed: RecordedSpeedTrace | null; position: RecordedPositionTrace | null } | null;
    rival: { speed: RecordedSpeedTrace | null; position: RecordedPositionTrace | null } | null;
  } | null>(null);
  const [recordedSpeedsReady, setRecordedSpeedsReady] = useState(true);
  const [recordedSpeedSessionId, setRecordedSpeedSessionId] = useState("");
  const [recordedSpeedMessage, setRecordedSpeedMessage] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [speedMap, setSpeedMap] = useState(false);
  const [line, setLine] = useState<Point[]>([]);
  const [draft, setDraft] = useState<Point[]>([]);
  const [linePointer, setLinePointer] = useState<Point | null>(null);
  const [editing, setEditing] = useState(false);
  const [image, setImage] = useState(trackMapUrl(track));
  const [imageFailed, setImageFailed] = useState(false);
  const [lineMessage, setLineMessage] = useState("");
  const [simulation, setSimulation] = useState<SolvedSimulation | null>(null);
  const [profileStatus, setProfileStatus] = useState("");
  const [syncStatus, setSyncStatus] = useState("");
  const clock = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    setStatus("Loading qualifying sessions…");
    setSessions([]);
    (async () => {
      try {
        let query = supabase
          .from("telemetry_sessions")
          .select("id,driver_name,track_name,category,session_type,results")
          .eq("season", season);
        const career = getActiveCareer();
        if (career) query = query.eq("career_slot", career);
        const { data, error } = await query;
        if (error) throw error;
        if (!active) return;
        const rows = (data ?? [])
          .filter(
            (s) =>
              trackSlug(s.track_name) === trackSlug(track) &&
              /quali|shootout/i.test(`${s.category} ${s.session_type}`) &&
              (cat === "Sprint"
                ? /sprint|shootout/i.test(`${s.category} ${s.session_type}`)
                : !/sprint|shootout/i.test(`${s.category} ${s.session_type}`)),
          )
          .sort((a, b) =>
            String(a.session_type).localeCompare(String(b.session_type), undefined, {
              numeric: true,
            }),
          ) as QualiSession[];
        setSessions(rows);
        setSelected(rows.at(-1)?.id ?? "");
        setStatus(rows.length ? "" : "No qualifying sessions uploaded for this weekend yet.");
      } catch {
        if (active)
          setStatus("Qualifying could not load. Check your connection and reload this page.");
      }
    })();
    return () => {
      active = false;
    };
  }, [season, track, cat]);

  useEffect(() => {
    setImage(trackMapUrl(track));
    setImageFailed(false);
    setEditing(false);
    setLinePointer(null);
    setLine(sharedRacingLine(track));
    setLineMessage("");
    let live = true;
    loadTrackData("racing_line", trackSlug(track))
      .then((saved) => {
        if (live && saved) setLine(resolveRacingLine(track, saved));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [track]);

  const session = sessions.find((s) => s.id === selected);
  const pair = useMemo(
    () =>
      session
        ? replayPair(Array.isArray(session.results) ? session.results : [], session.driver_name)
        : null,
    [session],
  );
  useEffect(() => {
    let active = true;
    setRecordedSpeeds(null);
    setRecordedSpeedSessionId(session?.id ?? "");
    setRecordedSpeedsReady(!session || !pair);
    setRecordedSpeedMessage("");
    if (!session || !pair) return;

    setRecordedSpeedsReady(false);
    setRecordedSpeedMessage("Checking for recorded lap speed and distance traces…");
    void (async () => {
      try {
        const { data: authData, error: authError } = await supabase.auth.getSession();
        if (authError) throw authError;
        const owner = authData.session?.user.id;
        if (!owner) {
          if (active)
            setRecordedSpeedMessage(
              "Sign in to load archived traces; speed and movement will be estimated.",
            );
          return;
        }

        const { data: archiveRow, error: archiveError } = await supabase
          .from("telemetry_channel_archives")
          .select("session_uid,object_path")
          .eq("session_id", session.id)
          .eq("user_id", owner)
          .maybeSingle();
        if (archiveError) throw archiveError;
        if (!archiveRow) {
          if (active)
            setRecordedSpeedMessage(
              "No PNGT archive for this qualifying session; using estimated speed and movement.",
            );
          return;
        }

        const { data: file, error: downloadError } = await supabase.storage
          .from("telemetry-channel-archives")
          .download(archiveRow.object_path);
        if (downloadError) throw downloadError;
        if (!file) throw new Error("The qualifying speed archive was not returned.");
        const archive = readPngtArchive(new Uint8Array(await file.arrayBuffer()));
        if (archive.sessionUid !== String(archiveRow.session_uid)) {
          throw new Error("The speed archive does not match this qualifying session.");
        }

        const traces = {
          player: recordedTracesForDriver(archive, pair.player.name, pair.player.lap),
          rival: recordedTracesForDriver(archive, pair.rival.name, pair.rival.lap),
        };
        if (!active) return;
        setRecordedSpeeds({ sessionId: session.id, ...traces });
        const speedCount =
          Number(Boolean(traces.player?.speed)) + Number(Boolean(traces.rival?.speed));
        const positionCount =
          Number(Boolean(traces.player?.position)) + Number(Boolean(traces.rival?.position));
        setRecordedSpeedMessage(
          [
            speedCount === 2
              ? "Recorded speeds for both drivers."
              : speedCount === 1
                ? "Recorded speed for one driver; the other is estimated."
                : "Speeds are estimated from track geometry.",
            positionCount === 2
              ? "Recorded lap-distance movement for both drivers, mapped onto the calibrated line."
              : positionCount === 1
                ? "Recorded lap-distance movement for one driver; the other follows the estimated profile."
                : "Movement follows the estimated lap profile.",
          ].join(" "),
        );
      } catch (error) {
        if (!active) return;
        const detail = error instanceof Error ? error.message : String(error);
        setRecordedSpeedMessage(`Recorded telemetry unavailable: ${detail}. Using estimates.`);
      } finally {
        if (active) setRecordedSpeedsReady(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [session, pair]);

  const activePair = useMemo(() => {
    if (!pair) return null;
    const traces = recordedSpeeds?.sessionId === session?.id ? recordedSpeeds : null;
    const withTrace = (
      driver: ReplayDriver,
      traces:
        | { speed: RecordedSpeedTrace | null; position: RecordedPositionTrace | null }
        | null
        | undefined,
    ) => ({
      ...driver,
      ...(traces?.speed
        ? {
            recordedSpeedTrace: traces.speed,
            topSpeedKmph: Math.max(...traces.speed.speeds),
            speedSource: "telemetry" as const,
          }
        : {}),
      ...(traces?.position ? { recordedPositionTrace: traces.position } : {}),
    });
    return {
      player: withTrace(pair.player, traces?.player),
      rival: withTrace(pair.rival, traces?.rival),
    };
  }, [pair, recordedSpeeds, session?.id]);
  const speedDataReady = recordedSpeedsReady && (!pair || recordedSpeedSessionId === session?.id);
  const duration = pair ? Math.max(pair.player.lap, pair.rival.lap) : 0;
  const fingerprint = useMemo(
    () =>
      activePair && speedDataReady && line.length >= 3
        ? simulationFingerprint(trackSlug(track), selected, line, [
            activePair.player,
            activePair.rival,
          ])
        : "",
    [activePair, speedDataReady, line, track, selected],
  );
  const solved = simulation?.fingerprint === fingerprint ? simulation : null;
  const speedRange = useMemo(() => {
    if (!solved) return null;
    return {
      min: Math.min(...solved.player.speeds),
      max: Math.max(...solved.player.speeds),
    };
  }, [solved]);
  // Geometry and heatmap elements are static during playback, not 60 Hz work.
  const linePoints = useMemo(
    () =>
      line.length ? [...line, line[0]].map((p) => `${p.x * 1080},${p.y * 608}`).join(" ") : "",
    [line],
  );
  const speedSegments = useMemo(() => {
    if (!solved || !speedMap || !speedRange) return null;
    return solved.player.points.map((p, i, points) => {
      const next = points[(i + 1) % points.length];
      return (
        <line
          key={i}
          x1={p.x * 1080}
          y1={p.y * 608}
          x2={next.x * 1080}
          y2={next.y * 608}
          stroke={relativeSpeedMapColor(solved.player.speeds[i], speedRange.min, speedRange.max)}
          strokeWidth="5"
          strokeLinecap="round"
        />
      );
    });
  }, [solved, speedMap, speedRange]);
  useEffect(() => {
    let active = true;
    setPlaying(false);
    setSimulation(null);
    setSyncStatus("");
    if (!activePair || !fingerprint) {
      setProfileStatus("");
      return;
    }
    setProfileStatus("Preparing lap simulation…");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const profile = await getSolvedSimulation({
          fingerprint,
          owner: data.session?.user.id ?? null,
          track: trackSlug(track),
          line,
          player: activePair.player,
          rival: activePair.rival,
          onSync: (message) => {
            if (active) setSyncStatus(message);
          },
        });
        if (active) {
          setSimulation(profile);
          setProfileStatus("");
        }
      } catch (error) {
        if (active) {
          const detail = error instanceof Error ? error.message : "Unknown simulation error.";
          setProfileStatus(`Lap simulation unavailable: ${detail}`);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [fingerprint, activePair, line, track]);
  const gap = solved ? liveDelta(elapsed, solved.player, solved.rival) : 0;
  const cornerDeltas = useMemo(
    () => (solved ? cornerTimeDeltas(solved.player, solved.rival) : []),
    [solved],
  );
  useEffect(() => {
    setPlaying(false);
    setElapsed(0);
  }, [selected]);
  useEffect(() => {
    if (!playing || !pair || !solved) return;
    let frame = 0;
    clock.current = null;
    const tick = (now: number) => {
      const dt = clock.current === null ? 0 : Math.min((now - clock.current) / 1000, 0.1);
      clock.current = now;
      setElapsed((previous) => Math.min(duration, previous + dt * speed));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, pair, duration, speed, solved]);
  useEffect(() => {
    if (duration > 0 && elapsed >= duration) setPlaying(false);
  }, [elapsed, duration]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || editing || !pair || !solved || imageFailed) return;
      const t = e.target as HTMLElement;
      if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(t.tagName)) return;
      e.preventDefault();
      if (elapsed >= duration) setElapsed(0);
      setPlaying((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, pair, solved, imageFailed, elapsed, duration]);

  async function saveLine() {
    if (draft.length < 3) return;
    setLine(draft);
    setEditing(false);
    setLinePointer(null);
    try {
      const ok = await saveTrackData("racing_line", trackSlug(track), draft);
      setLineMessage(
        ok
          ? "Saved to your account — it now shows on all your devices."
          : "Line updated here. Sign in to keep it on all your devices.",
      );
    } catch {
      setLineMessage("Line updated here, but saving to your account failed. Try again later.");
    }
  }
  const visibleLine = editing ? draft : line;
  const dots = activePair
    ? [
        { ...activePair.player, role: "You", className: "text-replay-player" },
        {
          ...activePair.rival,
          role: `P${activePair.rival.position}`,
          className: "text-replay-rival",
        },
      ]
    : [];

  return (
    <section className="quali-simulation w-full">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Qualifying sessions">
          {sessions.map((s) => (
            <Button
              key={s.id}
              variant={selected === s.id ? "default" : "outline"}
              onClick={() => setSelected(s.id)}
              aria-pressed={selected === s.id}
            >
              {s.session_type || s.category}
            </Button>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">
          Recorded lap-distance movement when available · mapped onto the calibrated line
        </span>
      </div>
      {status && (
        <p className="mb-4 text-sm text-muted-foreground" role="status">
          {status}
        </p>
      )}
      {profileStatus && (
        <p className="mb-4 text-sm text-muted-foreground" role="status">
          {profileStatus}
        </p>
      )}
      {recordedSpeedMessage && pair && (
        <p className="mb-4 text-sm text-muted-foreground" role="status">
          {recordedSpeedMessage}
        </p>
      )}
      {!status && !pair && (
        <p className="mb-4 text-sm text-muted-foreground">
          A valid player lap and{" "}
          {session?.results?.some((r) => r.name === session.driver_name && Number(r.position) === 1)
            ? "P2"
            : "P1"}{" "}
          lap are needed for this session.
        </p>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)] lg:items-start">
        <div className="relative mx-auto aspect-[1080/608] w-full min-w-0 max-w-[115.46svh] overflow-hidden rounded-md border border-border bg-background">
          {!imageFailed && (
            <img
              src={image}
              alt={`${track} circuit`}
              className="absolute inset-0 h-full w-full object-fill"
              onError={() => {
                if (image !== trackMapFallbackUrl(track)) setImage(trackMapFallbackUrl(track));
                else setImageFailed(true);
              }}
            />
          )}
          {imageFailed ? (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
              Track map unavailable
            </div>
          ) : (
            <svg
              viewBox="0 0 1080 608"
              className={`absolute inset-0 h-full w-full ${editing ? "cursor-none touch-manipulation" : "pointer-events-none"}`}
              role="img"
              aria-label="Qualifying lap simulation"
              onPointerMove={(e) => {
                if (editing) setLinePointer(mapPointAt(e.currentTarget, e.clientX, e.clientY));
              }}
              onPointerLeave={() => setLinePointer(null)}
              onClick={(e) => {
                if (!editing) return;
                const point = mapPointAt(e.currentTarget, e.clientX, e.clientY);
                setDraft((prev) => [...prev, point]);
              }}
            >
              {editing && visibleLine.length > 0 && (
                <>
                  <polyline
                    points={visibleLine.map((p) => `${p.x * 1080},${p.y * 608}`).join(" ")}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    className="text-replay-rival"
                  />
                  {visibleLine.map((p, i) => (
                    <circle
                      key={i}
                      cx={p.x * 1080}
                      cy={p.y * 608}
                      r={i === 0 ? 8 : 4}
                      fill="currentColor"
                      className={i === 0 ? "text-replay-player" : "text-replay-rival"}
                    />
                  ))}
                </>
              )}
              {editing && linePointer && (
                <g
                  transform={`translate(${linePointer.x * 1080} ${linePointer.y * 608})`}
                  pointerEvents="none"
                  aria-hidden="true"
                >
                  <circle
                    r="12"
                    fill="#22d3ee"
                    fillOpacity="0.35"
                    stroke="#111827"
                    strokeWidth="6"
                  />
                  <path
                    d="M-24 0h-8m40 0h8M0-24v-8m0 40v8"
                    fill="none"
                    stroke="#111827"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                  <path
                    d="M-24 0h-8m40 0h8M0-24v-8m0 40v8"
                    fill="none"
                    stroke="#f8fafc"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <circle r="4" fill="#22d3ee" stroke="#f8fafc" strokeWidth="2" />
                </g>
              )}
              {!editing && line.length >= 3 && (
                <polyline
                  points={linePoints}
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.18"
                  strokeWidth="2"
                  strokeDasharray="6 6"
                  className="text-foreground"
                />
              )}
              {!editing && speedSegments}
              {!editing &&
                solved &&
                dots.map((d) => {
                  const profile = d.role === "You" ? solved.player : solved.rival;
                  const progress = d.recordedPositionTrace
                    ? progressAtRecordedPosition(d.recordedPositionTrace, elapsed)
                    : progressAtTime(profile, elapsed);
                  const p = pointOnLine(profile.points, progress);
                  const previousTime = Math.max(0, elapsed - 0.8);
                  const previousProgress = d.recordedPositionTrace
                    ? progressAtRecordedPosition(d.recordedPositionTrace, previousTime)
                    : progressAtTime(profile, previousTime);
                  const trail = trailOnLine(profile.points, progress, progress - previousProgress);
                  return (
                    <g
                      key={d.role}
                      className={`${d.className} quali-car${playing ? " quali-car-moving" : ""}`}
                      transform={`translate(${p.x * 1080} ${p.y * 608})`}
                    >
                      {playing && (
                        <>
                          <polyline
                            points={trail
                              .map((point) => `${(point.x - p.x) * 1080},${(point.y - p.y) * 608}`)
                              .join(" ")}
                            fill="none"
                            stroke="currentColor"
                            strokeOpacity="0.8"
                            strokeWidth="5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <circle className="quali-car-pulse" r="18" fill="currentColor" />
                        </>
                      )}
                      <circle
                        r="11"
                        fill="currentColor"
                        stroke="var(--background)"
                        strokeWidth="3"
                      />
                      <circle r="3" fill="var(--background)" />
                    </g>
                  );
                })}
            </svg>
          )}
        </div>

        <aside
          className="flex min-w-0 flex-col gap-3 rounded-md border border-border bg-card/40 p-3"
          aria-label="Simulation controls"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                size="icon"
                aria-label={playing ? "Pause simulation" : "Play simulation"}
                title={playing ? "Pause" : "Play"}
                disabled={!solved || editing || imageFailed}
                onClick={() => {
                  if (elapsed >= duration) setElapsed(0);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? <Pause /> : <Play />}
              </Button>
              <Button
                variant="outline"
                size="icon"
                title="Restart"
                aria-label="Restart simulation"
                disabled={!pair}
                onClick={() => {
                  setPlaying(false);
                  setElapsed(0);
                }}
              >
                <RotateCcw />
              </Button>
            </div>
            <span className="font-mono text-sm tabular-nums">{format(elapsed)}</span>
          </div>

          {solved && pair && (
            <div
              className="rounded-md border border-border bg-background/60 px-3 py-2"
              title="Estimated time difference at the same point on the track; positive means you are behind."
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Live delta
                </span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${gap > 0.0005 ? "text-destructive" : "text-primary"}`}
                >
                  {gap > 0.0005 ? "+" : gap < -0.0005 ? "−" : "±"}
                  {Math.abs(gap).toFixed(3)}s
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {gap > 0.0005
                  ? `You are behind ${pair.rival.name}`
                  : gap < -0.0005
                    ? `You are ahead of ${pair.rival.name}`
                    : `Level with ${pair.rival.name}`}
                {" · same track point"}
              </p>
            </div>
          )}

          {solved && pair && cornerDeltas.length > 0 && (
            <section
              className="rounded-md border border-border bg-background/60 px-3 py-2"
              aria-label="Corner time comparison"
            >
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Corner-by-corner time
              </h3>
              <p className="mt-1 text-[10px] text-muted-foreground">
                Curvature-defined windows vs {pair.rival.name}; positive means slower.
              </p>
              <div className="mt-2 grid max-h-40 gap-1 overflow-y-auto">
                {cornerDeltas.map(({ corner, deltaSeconds }, index) => (
                  <div className="flex items-center justify-between gap-3 text-xs" key={corner}>
                    <span>Corner {index + 1}</span>
                    <span
                      className={`font-mono tabular-nums ${
                        deltaSeconds > 0.0005
                          ? "text-red-500"
                          : deltaSeconds < -0.0005
                            ? "text-green-500"
                            : "text-muted-foreground"
                      }`}
                    >
                      {deltaSeconds > 0.0005 ? "+" : deltaSeconds < -0.0005 ? "−" : "±"}
                      {Math.abs(deltaSeconds).toFixed(3)}s
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <label className="block">
            <span className="mb-1 block text-[11px] uppercase tracking-wider text-muted-foreground">
              Lap position
            </span>
            <input
              type="range"
              aria-label="Lap playback position"
              min="0"
              max={duration || 1}
              step="0.001"
              value={elapsed}
              disabled={!solved || editing}
              onChange={(e) => {
                setPlaying(false);
                setElapsed(Number(e.target.value));
              }}
              className="h-8 w-full touch-manipulation accent-primary"
            />
          </label>

          <div role="group" aria-label="Playback speed">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Speed
              </span>
              <span className="font-mono text-xs tabular-nums" aria-live="polite">
                {speed}×
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[1, 2, 4].map((value) => (
                <Button
                  key={value}
                  variant={speed === value ? "default" : "outline"}
                  aria-pressed={speed === value}
                  onClick={() => setSpeed(value)}
                >
                  {value}×
                </Button>
              ))}
            </div>
          </div>
          <Button
            variant={speedMap ? "secondary" : "outline"}
            aria-pressed={speedMap}
            aria-label="Toggle relative speed map"
            disabled={!solved || editing}
            onClick={() => setSpeedMap((value) => !value)}
          >
            <Thermometer />
            Speed map
          </Button>
          {solved && speedMap && speedRange && (
            <div className="space-y-1" aria-label="Estimated speed legend">
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>{solved.player.source === "telemetry" ? "Recorded" : "Estimated"} speed</span>
                <span>km/h</span>
              </div>
              <div className="quali-speed-legend h-2 w-full rounded-sm" />
              <div className="flex justify-between font-mono text-xs tabular-nums">
                <span>{Math.round(speedRange.min)}</span>
                <span>{Math.round((speedRange.min + speedRange.max) / 2)}</span>
                <span>{Math.round(speedRange.max)}</span>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-y border-border py-3">
            {dots.map((d) => {
              return (
                <div key={d.role} className="min-w-0">
                  <div className="flex min-w-0 items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full bg-current ${d.className}`}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold">{d.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {d.role} · P{d.position}
                          {elapsed >= d.lap ? " · Finished" : ""}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-sm font-semibold tabular-nums">
                        {format(d.lap)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-x-3 gap-y-1 pl-[18px] text-[10px] text-muted-foreground">
                    <span>
                      {d.recordedPositionTrace
                        ? `Recorded position · Lap ${d.recordedPositionTrace.lapNumber}${d.recordedSpeedTrace ? ` · peak ${d.topSpeedKmph?.toFixed(1)} km/h` : ""}`
                        : d.recordedSpeedTrace
                          ? `Recorded speed trace · Lap ${d.recordedSpeedTrace.lapNumber} · peak ${d.topSpeedKmph?.toFixed(1)} km/h`
                          : d.topSpeedKmph
                            ? `Recorded ${d.topSpeedKmph.toFixed(1)} km/h · ${d.speedSource === "speed-trap" ? "speed trap" : "session peak"}`
                            : "Top speed estimated from track geometry"}
                    </span>
                    {d.sectors && (
                      <span className="font-mono tabular-nums">
                        {d.sectors.map((x) => x.toFixed(3)).join(" · ")}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {pair && (
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="text-muted-foreground">Lap-time difference</span>
                <span className="font-mono">
                  {pair.player.lap >= pair.rival.lap ? "+" : "−"}
                  {Math.abs(pair.player.lap - pair.rival.lap).toFixed(3)}s
                </span>
              </div>
            )}
          </div>

          {!editing ? (
            <Button
              variant="outline"
              className="w-full"
              disabled={imageFailed}
              onClick={() => {
                setDraft([]);
                setEditing(true);
                setPlaying(false);
              }}
            >
              <Pencil />
              Set racing line
            </Button>
          ) : (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Undo point"
                title="Undo point"
                disabled={!draft.length}
                onClick={() => setDraft((p) => p.slice(0, -1))}
              >
                <Undo2 />
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                disabled={draft.length < 3}
                onClick={saveLine}
              >
                <Check />
                Export edited line
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Cancel line editing"
                title="Cancel"
                onClick={() => {
                  setEditing(false);
                  setLinePointer(null);
                }}
              >
                <X />
              </Button>
            </div>
          )}
          {editing && (
            <p className="text-sm text-muted-foreground">
              Start at the finish line, then tap around the circuit in driving order. {draft.length}{" "}
              points.
            </p>
          )}
          {!editing && line.length < 3 && !imageFailed && (
            <p className="text-sm text-muted-foreground">
              This track needs a racing line before playback is available.
            </p>
          )}
          <RacingLineActions
            track={track}
            mapUrl={image}
            line={editing ? draft : line}
            onDraft={(points) => {
              setLine(points);
              setDraft([]);
              setEditing(false);
              setPlaying(false);
              setLineMessage("");
            }}
          />
          {lineMessage && (
            <p role="status" className="text-xs text-muted-foreground">
              {lineMessage}
            </p>
          )}
          {syncStatus && (
            <p role="status" className="text-xs text-muted-foreground">
              {syncStatus}
            </p>
          )}
        </aside>
      </div>
    </section>
  );
}
