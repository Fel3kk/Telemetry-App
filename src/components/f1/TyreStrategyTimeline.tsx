import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getActiveCareer } from "@/lib/career";
import { canonicalTeam } from "@/lib/driver-identity";
import { COMPOUND_COLOR, COMPOUND_SHORT, compoundText } from "@/lib/strategies";
import { TEAM_COLORS } from "@/lib/team-colors";
import { supabase } from "@/lib/supabase";
import { comparisonDetailQuery, comparisonSessionsQuery } from "@/lib/telemetry-comparison-queries";
import type { ComparisonSession } from "@/lib/telemetry-comparison";
import { tyreStrategyTimeline } from "@/lib/tyre-strategy-timeline";

export function TyreStrategyTimeline({
  season,
  track,
  cat,
}: {
  season: number;
  track: string;
  cat?: string;
}) {
  const [owner, setOwner] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setAuthError(error.message);
        setOwner(data.session?.user.id ?? null);
        setAuthReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(error instanceof Error ? error.message : String(error));
        setAuthReady(true);
      });
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      setOwner(session?.user.id ?? null);
      setAuthReady(true);
      setAuthError(null);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  if (!authReady)
    return (
      <p role="status" className="text-sm text-white/50">
        Loading race sessions…
      </p>
    );
  if (authError)
    return (
      <p role="alert" className="text-sm text-red-300">
        Could not check your account: {authError}
      </p>
    );
  if (!owner)
    return <p className="text-sm text-white/50">Sign in to view uploaded race tyre strategies.</p>;
  return <OwnerTyreStrategyTimeline season={season} track={track} cat={cat} owner={owner} />;
}

function OwnerTyreStrategyTimeline({
  season,
  track,
  cat,
  owner,
}: {
  season: number;
  track: string;
  cat?: string;
  owner: string;
}) {
  const career = getActiveCareer();
  const sessionsQuery = useQuery({
    ...comparisonSessionsQuery(season, track, career, owner),
    staleTime: 30_000,
  });
  const sessions = useMemo(() => {
    const sprintView = cat === "Sprint";
    return (sessionsQuery.data ?? []).filter((session) => {
      const label = `${session.category} ${session.session_type ?? ""}`;
      const isSprint = /sprint/i.test(label) && !/shootout|qualifying|quali/i.test(label);
      const isRace = /race/i.test(label) && !isSprint && !/practice|quali|shootout/i.test(label);
      return sprintView ? isSprint : isRace;
    });
  }, [cat, sessionsQuery.data]);
  const [selectedId, setSelectedId] = useState("");
  const selectedSession = sessions.find((session) => session.id === selectedId) ?? sessions[0];
  const detailQuery = useQuery({
    ...comparisonDetailQuery(selectedSession?.id ?? "", owner, career),
    enabled: Boolean(selectedSession),
  });
  const session = detailQuery.data as ComparisonSession | undefined;
  const timeline = useMemo(
    () =>
      session ? tyreStrategyTimeline(session) : { drivers: [], totalLaps: 0, raceControlLaps: [] },
    [session],
  );
  const axisLaps = useMemo(() => {
    if (!timeline.totalLaps) return [];
    const laps = [1];
    for (let lap = 10; lap < timeline.totalLaps; lap += 10) laps.push(lap);
    if (timeline.totalLaps > 1) laps.push(timeline.totalLaps);
    return [...new Set(laps)];
  }, [timeline.totalLaps]);
  const raceControlStatuses = useMemo(
    () => [...new Set(timeline.raceControlLaps.flatMap((entry) => entry.statuses))],
    [timeline.raceControlLaps],
  );

  return (
    <section
      className="mb-6 rounded-lg border border-border bg-card/30 p-3 sm:p-4"
      aria-label="Race tyre strategy"
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-black">Race Tyre Strategy</h2>
          <p className="text-xs text-muted-foreground">
            Recorded tyre stints and pit laps from this weekend’s race telemetry.
          </p>
        </div>
        {sessions.length > 0 && (
          <label className="min-w-48 text-xs text-muted-foreground">
            Race session
            <select
              aria-label="Tyre strategy race session"
              value={selectedSession?.id ?? ""}
              onChange={(event) => setSelectedId(event.target.value)}
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-foreground"
            >
              {sessions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.session_type || item.category}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {sessionsQuery.isPending ? (
        <p role="status" className="py-4 text-sm text-muted-foreground">
          Loading weekend sessions…
        </p>
      ) : sessionsQuery.isError ? (
        <p role="alert" className="py-4 text-sm text-destructive">
          Could not load race sessions: {sessionsQuery.error.message}
        </p>
      ) : !sessions.length ? (
        <p className="py-4 text-sm text-muted-foreground">
          No race session uploaded for this weekend yet.
        </p>
      ) : detailQuery.isPending ? (
        <p role="status" className="py-4 text-sm text-muted-foreground">
          Loading race tyre telemetry…
        </p>
      ) : detailQuery.isError ? (
        <p role="alert" className="py-4 text-sm text-destructive">
          Could not load the selected race: {detailQuery.error.message}
        </p>
      ) : !timeline.drivers.length || !timeline.totalLaps ? (
        <p className="py-4 text-sm text-muted-foreground">
          No per-driver lap telemetry is saved for this race.
        </p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
            <span>{timeline.drivers.length} drivers with lap history</span>
            <span>{timeline.totalLaps} laps recorded</span>
            {Array.from(
              new Set(
                timeline.drivers.flatMap((driver) =>
                  driver.stints.map((stint) => stint.compound).filter(Boolean),
                ),
              ),
            ).map((compound) => (
              <span key={compound} className="inline-flex items-center gap-1">
                <i
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: compoundColor(compound) }}
                />
                {compound}
              </span>
            ))}
            <span className="font-bold uppercase tracking-wide">Race control:</span>
            {raceControlStatuses.length ? (
              raceControlStatuses.map((status) => (
                <span key={status} className="inline-flex items-center gap-1">
                  <i
                    className="size-2.5 rounded-sm"
                    style={{ backgroundColor: raceControlColor(status) }}
                  />
                  {status}
                </span>
              ))
            ) : (
              <span>No race-control status recorded</span>
            )}
          </div>
          <div className="overflow-x-auto rounded-md border border-border/70">
            <div className="min-w-[760px] bg-background/30">
              <div
                className="grid items-end gap-3 border-b border-border bg-background/60 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
                style={{ gridTemplateColumns: "minmax(150px, 190px) minmax(500px, 1fr)" }}
              >
                <span>Position · Driver</span>
                <div className="relative h-4">
                  {axisLaps.map((lap) => (
                    <span
                      key={lap}
                      className="absolute -translate-x-1/2 font-mono tabular-nums"
                      style={{
                        left: `${((lap - 1) / Math.max(1, timeline.totalLaps - 1)) * 100}%`,
                      }}
                    >
                      {lap}
                    </span>
                  ))}
                </div>
              </div>
              {timeline.drivers.map((driver) => {
                const gained =
                  driver.gridPosition != null && driver.position != null
                    ? driver.gridPosition - driver.position
                    : null;
                const teamColor = TEAM_COLORS[canonicalTeam(driver.team ?? "")] ?? "#94a3b8";
                return (
                  <div
                    key={driver.name}
                    className="grid items-center gap-3 border-b border-border/60 px-3 py-1.5 last:border-0 hover:bg-white/[0.03]"
                    style={{ gridTemplateColumns: "minmax(150px, 190px) minmax(500px, 1fr)" }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-7 shrink-0 font-mono text-[10px] text-muted-foreground">
                        {driver.position ? `P${driver.position}` : "—"}
                      </span>
                      <span className="truncate text-[11px] font-semibold" title={driver.name}>
                        {driver.name}
                      </span>
                      {gained != null && gained !== 0 && (
                        <span
                          className={`shrink-0 font-mono text-[9px] ${gained > 0 ? "text-emerald-400" : "text-red-400"}`}
                        >
                          {gained > 0 ? `+${gained}` : gained}
                        </span>
                      )}
                    </div>
                    <div className="relative h-7 overflow-hidden rounded-sm border border-border/50 bg-black/25">
                      {driver.stints.map((stint, index) => {
                        const left = ((stint.startLap - 1) / timeline.totalLaps) * 100;
                        const width =
                          ((stint.endLap - stint.startLap + 1) / timeline.totalLaps) * 100;
                        return (
                          <div
                            key={`${stint.startLap}-${index}`}
                            title={`${stint.compound || "Compound not recorded"} · L${stint.startLap}–L${stint.endLap}`}
                            className="absolute inset-y-0 flex items-center justify-center truncate px-0.5 text-[9px] font-black"
                            style={{
                              left: `${left}%`,
                              width: `${width}%`,
                              backgroundColor: compoundColor(stint.compound),
                              color: compoundText(stint.compound),
                              borderRight: "1px solid rgba(0,0,0,.7)",
                            }}
                          >
                            {width >= 6
                              ? (COMPOUND_SHORT[stint.compound] ??
                                stint.compound.slice(0, 1).toUpperCase())
                              : ""}
                          </div>
                        );
                      })}
                      {timeline.raceControlLaps.map((entry) => {
                        const status = entry.statuses[0];
                        const left = ((entry.lap - 1) / timeline.totalLaps) * 100;
                        const width = 100 / timeline.totalLaps;
                        return (
                          <span
                            key={`${entry.lap}-${entry.statuses.join("-")}`}
                            role="img"
                            aria-label={`${entry.statuses.join(", ")} on lap ${entry.lap}`}
                            title={`${entry.statuses.join(", ")} · Lap ${entry.lap}`}
                            className="absolute inset-y-0 z-[5] flex items-center justify-center overflow-hidden border-x text-[8px] font-black text-white"
                            style={{
                              left: `${left}%`,
                              width: `${width}%`,
                              backgroundColor: `${raceControlColor(status)}99`,
                              borderColor: `${raceControlColor(status)}dd`,
                            }}
                          >
                            {width >= 4 ? raceControlMarker(entry.statuses) : ""}
                          </span>
                        );
                      })}
                      {driver.pitLaps.map((lap) => (
                        <span
                          key={lap}
                          title={`Pit lap ${lap}`}
                          aria-label={`Pit lap ${lap}`}
                          className="absolute top-1/2 z-10 grid size-4 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white bg-black text-[7px] font-bold text-white"
                          style={{ left: `${((lap - 0.5) / timeline.totalLaps) * 100}%` }}
                        >
                          {lap}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground">
            Tyre colours indicate recorded compounds; numbered circles mark pit laps, while coloured
            lap bands mark recorded SC, VSC, or red-flag statuses. Missing telemetry is left blank.
          </p>
        </>
      )}
    </section>
  );
}

function compoundColor(compound: string) {
  return COMPOUND_COLOR[compound] ?? "#64748b";
}

function raceControlColor(status: string) {
  if (/red/i.test(status)) return "#ef4444";
  if (/vsc|virtual/i.test(status)) return "#eab308";
  if (/sc|safety/i.test(status)) return "#f97316";
  return "#8b5cf6";
}

function raceControlMarker(statuses: string[]) {
  return statuses
    .map((status) => {
      if (/red/i.test(status)) return "R";
      if (/vsc|virtual/i.test(status)) return "V";
      if (/sc|safety/i.test(status)) return "SC";
      return status.slice(0, 1).toUpperCase();
    })
    .join("/");
}
