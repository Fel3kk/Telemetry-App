import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { selectTelemetrySession, sessionLaps, racePositionHistory } from "@/lib/native-session-view";
import { adaptNativeLaps } from "@/lib/native-lap-telemetry";
import { TelemetrySessionPicker } from "./TelemetrySessionPicker";
import { buildIncidentTimeline, buildOvertakeTimeline, type RaceIncident } from "@/lib/race-incidents";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";
import { DnfBadge } from "./DnfBadge";
import { TeamBadge } from "./TeamBadge";

type Props = { season: number; track: string; cat?: string };

function fmtLapTime(ms: unknown) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return "—";
  const minutes = Math.floor(value / 60000);
  const seconds = ((value % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${minutes}:${seconds}`;
}

function isDnf(entry: any) {
  const status = String(entry?.status || "").toUpperCase();
  return entry?.is_dnf === true || Boolean(status && !/FINISHED|ACTIVE/.test(status));
}

export function NativeRaceStory({ season, track, cat }: Props) {
  const { weekendSessions: sessions, loading, error } = useWeekendTelemetry();

  const [selectedId, setSelectedId] = useState<string>();
  const session = useMemo(() => selectTelemetrySession(sessions, cat, selectedId), [sessions, cat, selectedId]);
  const picker = <TelemetrySessionPicker sessions={sessions} selected={session} onSelect={setSelectedId} />;
  if (loading && !sessions.length) return <div className="py-10 text-center text-sm text-muted-foreground">Loading race story…</div>;
  if (error && !sessions.length) return picker;
  if (!session) return <>{picker}<p className="py-8 text-center text-muted-foreground">No matching race session uploaded for this weekend.</p></>;
  const story = session.race_story ?? {};
  const positionHistory = racePositionHistory(session);
  const pitLaps = new Set<number>();
  (Array.isArray(session.stints) ? session.stints : []).forEach((stint: any, index: number, stints: any[]) => {
    if (index < stints.length - 1) {
      const pitLap = Number(stint.end_lap ?? stint.endLap);
      if (pitLap > 0) pitLaps.add(pitLap);
    }
  });
  const positionChartData = positionHistory.map((point: any) => {
    const row: Record<string, any> = { lap: point.lap, player: point.position };
    (story.podium || []).forEach((podium: any, index: number) => {
      const pointForLap = (podium.history || []).find((historyPoint: any) => Number(historyPoint.lap) === Number(point.lap));
      if (pointForLap) row[`rival${index + 1}`] = pointForLap.position;
    });
    return row;
  });
  const start = session.starting_position ?? positionHistory[0]?.position;
  const finish = session.finishing_position ?? positionHistory[positionHistory.length - 1]?.position;
  const gained = start != null && finish != null ? Number(start) - Number(finish) : 0;
  const made = Array.isArray(story.overtakes_made) ? story.overtakes_made : [];
  const lost = Array.isArray(story.overtakes_suffered) ? story.overtakes_suffered : [];
  const classification = Array.isArray(story.classification ?? session.results) ? [...(story.classification ?? session.results)].sort((a: any, b: any) => (isDnf(a) ? 999 : Number(a.position) || 999) - (isDnf(b) ? 999 : Number(b.position) || 999)) : [];
  const laps = sessionLaps(session);
  const chartLaps = adaptNativeLaps(laps);
  const damaged = laps.filter((lap: any) => lap?.damage && Object.values(lap.damage).some((value) => typeof value === "number" && value > 0));
  const incidentTimeline = buildIncidentTimeline(story, laps);
  const overtakeTimeline = buildOvertakeTimeline(story, laps);

  return (
    <div className="space-y-4">
      {picker}
      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ["Start", start ? `P${start}` : "—"],
          ["Finish", finish ? `P${finish}` : "—"],
          ["Positions", gained === 0 ? "—" : `${gained > 0 ? "+" : ""}${gained}`],
          ["Fastest lap", fmtLapTime(story.fastest_lap?.lap_time_ms ?? story.fastest_lap?.time_ms)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-card/60 p-4">
            <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-black">{value}</div>
          </div>
        ))}
      </section>

      <section className="telemetry-sheet p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Position timeline</h2>
        <div className="telemetry-plot h-64 w-full">
          {positionChartData.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No recorded position timeline in this saved session.</p> : <ResponsiveContainer width="100%" height="100%">
            <LineChart data={positionChartData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
              {[...pitLaps].map((lap) => <ReferenceLine key={`pit-${lap}`} x={lap} stroke="var(--telemetry-blue)" strokeDasharray="5 5" label={{ value: "PIT", fill: "var(--telemetry-blue)", fontSize: 9, position: "insideTop" }} />)}
              <XAxis dataKey="lap" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
              <YAxis reversed domain={[1, "dataMax"]} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(position) => `P${position}`} />
              <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4 }} labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`P${value}`, "Position"]} />
              <Line isAnimationActive={false} type="stepAfter" dataKey="player" name={story.player_name || "You"} stroke="var(--replay-player)" strokeWidth={3} dot={{ r: 3, fill: "var(--replay-player)" }} activeDot={{ r: 5 }} />
              {(story.podium || []).map((podium: any, index: number) => (
                <Line isAnimationActive={false} key={podium.name || index} type="stepAfter" dataKey={`rival${index + 1}`} name={podium.name || `P${index + 1}`} stroke={["var(--telemetry-blue)", "var(--tyre-intermediate)", "var(--tyre-medium)"][index]} strokeWidth={2} dot={false} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="telemetry-sheet p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Overtakes · Made</h2>
          {made.length ? made.map((event: any, index: number) => (
            <div key={index} className="flex justify-between border-b border-border/60 py-2 text-sm last:border-0">
              <span>Lap {event.lap ?? "—"} vs {event.opponent || "—"}</span>
              <span className="font-bold text-emerald-400">Passed</span>
            </div>
          )) : <div className="text-sm text-muted-foreground">No overtakes recorded.</div>}
        </section>
        <section className="telemetry-sheet p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Overtakes · Conceded</h2>
          {lost.length ? lost.map((event: any, index: number) => (
            <div key={index} className="flex justify-between border-b border-border/60 py-2 text-sm last:border-0">
              <span>Lap {event.lap ?? "—"} vs {event.opponent || "—"}</span>
              <span className="font-bold text-red-400">Lost</span>
            </div>
          )) : <div className="text-sm text-muted-foreground">No positions conceded recorded.</div>}
        </section>
      </div>

      {(made.length > 0 || lost.length > 0) && (
        <section className="telemetry-sheet p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Combat timeline</h2>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={[
                  ...made.map((event: any) => ({ lap: Number(event.lap) || 0, made: 1, lost: 0 })),
                  ...lost.map((event: any) => ({ lap: Number(event.lap) || 0, made: 0, lost: 1 })),
                ].sort((a, b) => a.lap - b.lap)}
                margin={{ top: 8, right: 8, bottom: 8, left: -18 }}
              >
                <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
                <XAxis dataKey="lap" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                <YAxis allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
                <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4 }} />
                <Bar isAnimationActive={false} dataKey="made" name="Overtakes made" stackId="combat" fill="var(--tyre-intermediate)" radius={[3, 3, 0, 0]} />
                <Bar isAnimationActive={false} dataKey="lost" name="Positions lost" stackId="combat" fill="var(--replay-player)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {Array.isArray(story.pace_delta) && story.pace_delta.length > 0 && (
        <section className="telemetry-sheet p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Pace delta vs field median</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={story.pace_delta.map((point: any) => ({
                  lap: point.lap,
                  delta: Number(point.delta_ms ?? point.delta ?? 0) / (point.delta_ms != null ? 1000 : 1),
                }))}
                margin={{ top: 8, right: 8, bottom: 8, left: -18 }}
              >
                <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
                <XAxis dataKey="lap" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(value) => `${value > 0 ? "+" : ""}${Number(value).toFixed(1)}s`} />
                <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4 }} labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${value > 0 ? "+" : ""}${Number(value).toFixed(3)}s`, "Vs median"]} />
                <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
                <Line isAnimationActive={false} type="monotone" dataKey="delta" stroke="var(--telemetry-violet)" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {laps.length > 0 && (
        <section className="telemetry-sheet p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Lap telemetry</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartLaps.map((lap) => ({ lap: lap.lap, fuel: lap.fuel, ers: lap.ersRemaining }))}
                margin={{ top: 8, right: 8, bottom: 8, left: -18 }}
              >
                <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
                <XAxis dataKey="lap" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                <YAxis yAxisId="fuel" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
                <YAxis yAxisId="ers" orientation="right" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
                <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4 }} labelFormatter={(lap) => `Lap ${lap}`} />
                <Line isAnimationActive={false} yAxisId="fuel" type="monotone" dataKey="fuel" name="Fuel (kg)" stroke="var(--telemetry-blue)" strokeWidth={2} dot={false} connectNulls />
                <Line isAnimationActive={false} yAxisId="ers" type="monotone" dataKey="ers" name="ERS remaining (MJ)" stroke="var(--tyre-intermediate)" strokeWidth={2} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="telemetry-sheet p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Collisions, incidents & stewards</h2>
        {incidentTimeline.length === 0 ? <p className="text-sm text-muted-foreground">No collision, warning or penalty events saved.</p> : <div className="divide-y divide-border">{incidentTimeline.map((event) => <div key={event.id} className="grid grid-cols-[60px_minmax(0,1fr)] gap-3 py-3 text-sm"><span className="font-mono text-muted-foreground">{event.lap == null ? "—" : `L${event.lap}`}</span><div><strong className={event.kind === "warning" ? "text-incident-warning" : event.kind === "mechanical" ? "text-incident-mechanical" : "text-incident-collision"}>{event.title}</strong><p className="mt-1 text-muted-foreground">{event.description}</p>{event.rival && <p className="text-xs">{event.rival}</p>}{event.damage.map((change) => <span key={change.part} className="mr-3 text-xs text-incident-mechanical">{change.part.replaceAll("_", " ")}: {change.fault ? "fault" : `+${change.delta?.toFixed(1)}%`}</span>)}</div></div>)}</div>}

      </section>

      <section className="telemetry-sheet p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Damage correlation</h2>
        {damaged.length ? (
          <>
            <div className="mb-3 h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={damaged.map((lap: any) => ({ lap: lap.lap, ...lap.damage }))}
                  margin={{ top: 8, right: 8, bottom: 8, left: -18 }}
                >
                  <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
                  <XAxis dataKey="lap" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                  <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(value) => `${value}%`} />
                  <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4 }} labelFormatter={(lap) => `Lap ${lap}`} />
                  {["fl_wing", "fr_wing", "rear_wing", "floor", "diffuser", "sidepod", "gearbox", "engine"].filter((part) => damaged.some((lap: any) => Number(lap.damage?.[part] || 0) > 0)).map((part, index) => (
                    <Line isAnimationActive={false} key={part} type="monotone" dataKey={part} name={part.replaceAll("_", " ")} stroke={["var(--replay-player)", "var(--telemetry-orange)", "var(--tyre-medium)", "var(--telemetry-violet)", "var(--telemetry-blue)", "var(--tyre-intermediate)", "var(--incident-mechanical)", "var(--chart-2)"][index]} strokeWidth={2} dot={false} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {damaged.map((lap: any, index: number) => (
                <div key={index} className="rounded-lg border border-border/70 px-3 py-2 text-sm">
                  <span className="mr-2 font-bold">Lap {lap.lap}</span>
                  {Object.entries(lap.damage).filter(([, value]) => typeof value === "number" && value > 0).map(([part, value]) => (
                    <span key={part} className="mr-2 text-xs text-red-400">{part}: {String(value)}%</span>
                  ))}
                </div>
              ))}
            </div>
          </>
        ) : <div className="text-sm text-muted-foreground">No per-lap damage changes were saved.</div>}
      </section>

      {classification.length > 0 && (
        <section className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-card text-xs uppercase text-muted-foreground"><tr><th className="px-3 py-2 text-left">Pos</th><th className="px-3 py-2 text-left">Driver</th><th className="px-3 py-2 text-left">Team</th><th className="px-3 py-2 text-left">Status</th></tr></thead>
            <tbody>{classification.map((entry: any, index: number) => (
              <tr key={`${entry.name}-${index}`} className="border-t border-border/60"><td className="px-3 py-2 font-bold">{isDnf(entry) ? "DNF" : `P${entry.position ?? "—"}`}</td><td className="px-3 py-2">{entry.name}</td><td className="px-3 py-2 text-muted-foreground">{entry.team || "—"}</td><td className="px-3 py-2 text-muted-foreground">{entry.status || "—"}</td></tr>
            ))}</tbody>
          </table>
        </section>
      )}
    </div>
  );
}
