import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { trackSlug } from "@/lib/f1-shell";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";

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

  const session = useMemo(() => {
    const weekend = sessions.filter((row) => trackSlug(row.track_name) === track);
    const exact = cat ? weekend.filter((row) => row.category === cat) : [];
    return (exact.find((row) => row.category !== "Practice") || weekend.find((row) => row.category === "Race" || row.category === "Sprint") || weekend[0]);
  }, [sessions, track, cat]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading race story...</div>;
  if (error) return <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">{error}</div>;
  if (!session) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No race session uploaded for this weekend.</div>;

  const story = session.race_story;
  if (!story || !Array.isArray(story.position_history) || !story.position_history.length) {
    return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No race timeline in this session. Re-upload the original race JSON or a race summary with rich race data.</div>;
  }

  const positionHistory = [...story.position_history].sort((a: any, b: any) => Number(a.lap) - Number(b.lap));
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
  const start = positionHistory[0]?.position;
  const finish = positionHistory[positionHistory.length - 1]?.position;
  const gained = start != null && finish != null ? Number(start) - Number(finish) : 0;
  const made = Array.isArray(story.overtakes_made) ? story.overtakes_made : [];
  const lost = Array.isArray(story.overtakes_suffered) ? story.overtakes_suffered : [];
  const classification = Array.isArray(story.classification) ? [...story.classification].sort((a: any, b: any) => (isDnf(a) ? 999 : Number(a.position) || 999) - (isDnf(b) ? 999 : Number(b.position) || 999)) : [];
  const incidents = [
    ...(Array.isArray(story.collisions) ? story.collisions : []),
    ...(Array.isArray(story.incidents) ? story.incidents : []),
    ...(Array.isArray(story.contacts) ? story.contacts : []),
  ];
  const stewardEvents = [
    ...(Array.isArray(story.stewards) ? story.stewards : []),
    ...(Array.isArray(story.warnings) ? story.warnings : []),
    ...(Array.isArray(story.track_limit_warnings) ? story.track_limit_warnings : []),
    ...(Array.isArray(story.penalties) ? story.penalties : []),
  ];
  const laps = Array.isArray(session.lap_history) ? session.lap_history : [];
  const damaged = laps.filter((lap: any) => lap?.damage && Object.values(lap.damage).some((value) => typeof value === "number" && value > 0));

  return (
    <div className="space-y-4">
      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ["Start", start ? `P${start}` : "—"],
          ["Finish", finish ? `P${finish}` : "—"],
          ["Positions", gained === 0 ? "—" : `${gained > 0 ? "+" : ""}${gained}`],
          ["Fastest lap", fmtLapTime(story.fastest_lap?.lap_time_ms ?? story.fastest_lap?.time_ms)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-card/60 p-4">
            <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-black">{value}</div>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-border bg-card/50 p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Position timeline</h2>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={positionChartData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
              {[...pitLaps].map((lap) => <ReferenceLine key={`pit-${lap}`} x={lap} stroke="#60a5fa" strokeDasharray="5 5" label={{ value: "PIT", fill: "#60a5fa", fontSize: 9, position: "insideTop" }} />)}
              <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
              <YAxis reversed domain={[1, "dataMax"]} allowDecimals={false} tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(position) => `P${position}`} />
              <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`P${value}`, "Position"]} />
              <Line type="stepAfter" dataKey="player" name={story.player_name || "You"} stroke="#ef4444" strokeWidth={3} dot={{ r: 3, fill: "#ef4444" }} activeDot={{ r: 5 }} />
              {(story.podium || []).map((podium: any, index: number) => (
                <Line key={podium.name || index} type="stepAfter" dataKey={`rival${index + 1}`} name={podium.name || `P${index + 1}`} stroke={["#3b82f6", "#22c55e", "#eab308"][index]} strokeWidth={2} dot={false} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-card/50 p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Overtakes · Made</h2>
          {made.length ? made.map((event: any, index: number) => (
            <div key={index} className="flex justify-between border-b border-border/60 py-2 text-sm last:border-0">
              <span>Lap {event.lap ?? "—"} vs {event.opponent || "—"}</span>
              <span className="font-bold text-emerald-400">Passed</span>
            </div>
          )) : <div className="text-sm text-muted-foreground">No overtakes recorded.</div>}
        </section>
        <section className="rounded-xl border border-border bg-card/50 p-4">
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
        <section className="rounded-xl border border-border bg-card/50 p-4">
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
                <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
                <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                <YAxis allowDecimals={false} tick={{ fill: "#9ca3af", fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="made" name="Overtakes made" stackId="combat" fill="#22c55e" radius={[3, 3, 0, 0]} />
                <Bar dataKey="lost" name="Positions lost" stackId="combat" fill="#ef4444" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {Array.isArray(story.pace_delta) && story.pace_delta.length > 0 && (
        <section className="rounded-xl border border-border bg-card/50 p-4">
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
                <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
                <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(value) => `${value > 0 ? "+" : ""}${Number(value).toFixed(1)}s`} />
                <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${value > 0 ? "+" : ""}${Number(value).toFixed(3)}s`, "Vs median"]} />
                <ReferenceLine y={0} stroke="#9ca3af" strokeDasharray="4 4" />
                <Line type="monotone" dataKey="delta" stroke="#a78bfa" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {laps.length > 0 && (
        <section className="rounded-xl border border-border bg-card/50 p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Lap telemetry</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={laps.map((lap: any) => ({
                  lap: lap.lap ?? lap["lap-number"] ?? 0,
                  fuel: lap.fuel_kg ?? lap.fuel ?? null,
                  ers: lap.ers ?? lap.ers_deployed ?? lap.ers_pct ?? null,
                }))}
                margin={{ top: 8, right: 8, bottom: 8, left: -18 }}
              >
                <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
                <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} />
                <Tooltip labelFormatter={(lap) => `Lap ${lap}`} />
                <Line type="monotone" dataKey="fuel" name="Fuel" stroke="#60a5fa" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="ers" name="ERS" stroke="#22c55e" strokeWidth={2} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-border bg-card/50 p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Collisions, incidents & stewards</h2>
        {incidents.length === 0 && stewardEvents.length === 0 ? (
          <div className="text-sm text-muted-foreground">No collision, warning or penalty events saved.</div>
        ) : (
          <div className="space-y-2">
            {[...incidents.map((event: any) => ({ type: "Incident", event })), ...stewardEvents.map((event: any) => ({ type: "Stewards", event }))].map(({ type, event }: any, index: number) => (
              <div key={index} className="grid grid-cols-[70px_70px_1fr] gap-2 border-b border-border/60 py-2 text-sm last:border-0">
                <span className="font-bold text-amber-400">{type}</span>
                <span className="text-muted-foreground">{event.lap != null ? `Lap ${event.lap}` : event.time || "—"}</span>
                <span>{event.description || event.rival || event.driver || event.type || event.reason || event.warning || event.penalty || JSON.stringify(event)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card/50 p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Damage correlation</h2>
        {damaged.length ? (
          <>
            <div className="mb-3 h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={damaged.map((lap: any) => ({ lap: lap.lap, ...lap.damage }))}
                  margin={{ top: 8, right: 8, bottom: 8, left: -18 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
                  <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
                  <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(value) => `${value}%`} />
                  <Tooltip labelFormatter={(lap) => `Lap ${lap}`} />
                  {["fl_wing", "fr_wing", "rear_wing", "floor", "diffuser", "sidepod", "gearbox", "engine"].filter((part) => damaged.some((lap: any) => Number(lap.damage?.[part] || 0) > 0)).map((part, index) => (
                    <Line key={part} type="monotone" dataKey={part} name={part.replaceAll("_", " ")} stroke={["#ef4444", "#f97316", "#eab308", "#a855f7", "#3b82f6", "#22c55e", "#ec4899", "#14b8a6"][index]} strokeWidth={2} dot={false} connectNulls />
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
        <section className="overflow-x-auto rounded-xl border border-border">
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
