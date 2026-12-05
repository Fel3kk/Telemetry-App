import { useMemo, useState } from "react";
import { trackSlug } from "@/lib/f1-shell";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";

type Props = { season: number; track: string; cat?: string; view: string };

export function NativeSessionData({ season, track, cat, view }: Props) {
  const { weekendSessions: sessions, loading } = useWeekendTelemetry();
  const [gapMode, setGapMode] = useState<"leader" | "next">("leader");
  const [raceDistance, setRaceDistance] = useState<25 | 50 | 100>(100);

  const weekend = useMemo(() => sessions.filter((row) => trackSlug(row.track_name) === track), [sessions, track]);
  const session = useMemo(() => {
    if (view === "quali-results") return weekend.find((row) => row.category === "Qualifying") || weekend.find((row) => row.category === "Sprint Shootout");
    return cat ? weekend.find((row) => row.category === cat) || weekend[0] : weekend[0];
  }, [weekend, cat, view]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading session data...</div>;
  if (!session) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No {view === "quali-results" ? "qualifying" : "session"} data uploaded for this weekend.</div>;

  if (view === "quali-results") {
    const results = [...(session.results || [])].sort((a: any, b: any) => Number(a.position) - Number(b.position));
    const lapTimeToSeconds = (value: unknown) => {
      const text = String(value || "");
      const match = text.match(/(?:(\d+):)?(\d+(?:\.\d+)?)/);
      return match ? (match[1] ? Number(match[1]) * 60 : 0) + Number(match[2]) : null;
    };
    const leader = lapTimeToSeconds(results.find((entry: any) => Number(entry.position) === 1)?.best_lap);
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-end gap-1 rounded-lg border border-border bg-card/40 p-1">
          <button onClick={() => setGapMode("leader")} className={`rounded-md px-3 py-1.5 text-xs font-bold ${gapMode === "leader" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Gap to leader</button>
          <button onClick={() => setGapMode("next")} className={`rounded-md px-3 py-1.5 text-xs font-bold ${gapMode === "next" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Gap to next</button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-card text-[10px] uppercase text-muted-foreground"><tr><th className="px-3 py-2 text-left">Pos</th><th className="px-3 py-2 text-left">Driver</th><th className="px-3 py-2 text-left">Q1</th><th className="px-3 py-2 text-left">Q2</th><th className="px-3 py-2 text-left">Q3</th><th className="px-3 py-2 text-right">Best / Gap</th></tr></thead>
            <tbody>{results.map((entry: any, index: number) => {
              const seconds = lapTimeToSeconds(entry.best_lap);
              const reference = gapMode === "leader" ? leader : lapTimeToSeconds(results[index - 1]?.best_lap);
              const gap = seconds != null && reference != null && Number(entry.position) > (gapMode === "leader" ? 1 : 0) ? `+${(seconds - reference).toFixed(3)}s` : "—";
              const compound = entry.tyre || entry.compound || entry.tyre_compound;
              return (
                <tr key={`${entry.name}-${index}`} className="border-t border-border/60">
                  <td className="px-3 py-3 font-black text-primary">P{entry.position ?? "—"}</td>
                  <td className="px-3 py-3 font-bold">{entry.name}</td>
                  <td className="px-3 py-3 text-muted-foreground">{entry.q1 || "—"}{compound && <TyreBadge compound={compound} />}</td>
                  <td className="px-3 py-3 text-muted-foreground">{entry.q2 || "—"}</td>
                  <td className="px-3 py-3 text-muted-foreground">{entry.q3 || "—"}</td>
                  <td className="px-3 py-3 text-right font-mono">{entry.best_lap || "—"} <span className="ml-1 text-xs text-amber-300">{gap}</span></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </div>
    );
  }

  function TyreBadge({ compound }: { compound: unknown }) {
    const name = String(compound || "Unknown");
    const color = /soft/i.test(name) ? "#ef4444" : /medium/i.test(name) ? "#eab308" : /hard/i.test(name) ? "#d1d5db" : /inter/i.test(name) ? "#22c55e" : /wet/i.test(name) ? "#3b82f6" : "#6b7280";
    return <span className="ml-2 inline-flex rounded-full px-2 py-0.5 text-[9px] font-bold uppercase" style={{ backgroundColor: `${color}22`, color }}>{name}</span>;
  }

  const laps = Array.isArray(session.lap_history) ? session.lap_history : [];
  if (view === "practice") {
    const lapTimes = laps.map((lap: any) => {
      const ms = Number((lap.lap_time_ms ?? lap.lap_time_in_ms ?? lap["lap-time-in-ms"]) || 0);
      return ms > 0 ? ms / 1000 : null;
    }).filter((value): value is number => value != null);
    const mean = lapTimes.length ? lapTimes.reduce((sum, value) => sum + value, 0) / lapTimes.length : null;
    const variance = lapTimes.length && mean != null ? lapTimes.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lapTimes.length : null;
    const consistency = variance != null ? Math.max(0, 100 - Math.sqrt(variance) * 4) : null;
    const stints = Array.isArray(session.stints) ? session.stints : [];
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {([25, 50, 100] as const).map((distance) => (
            <button key={distance} onClick={() => setRaceDistance(distance)} className={`rounded-lg border px-2 py-3 text-xs font-bold ${raceDistance === distance ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
              {distance}% race distance
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-card/50 p-4"><div className="text-[10px] uppercase text-muted-foreground">Preset</div><div className="mt-1 text-2xl font-black">{raceDistance}%</div></div>
          <div className="rounded-xl border border-border bg-card/50 p-4"><div className="text-[10px] uppercase text-muted-foreground">Consistency</div><div className="mt-1 text-2xl font-black">{consistency == null ? "—" : `${consistency.toFixed(1)}%`}</div></div>
          <div className="rounded-xl border border-border bg-card/50 p-4"><div className="text-[10px] uppercase text-muted-foreground">Stints</div><div className="mt-1 text-2xl font-black">{stints.length || "—"}</div></div>
        </div>
        {stints.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {stints.map((stint: any, index: number) => (
              <div key={index} className="rounded-xl border border-border px-3 py-3">
                <div className="flex items-center justify-between"><span className="font-bold">Stint {index + 1}</span><TyreBadge compound={stint.compound || stint.tyre || "Unknown"} /></div>
                <div className="mt-1 text-xs text-muted-foreground">Laps {stint.start_lap ?? stint.startLap ?? "—"}–{stint.end_lap ?? stint.endLap ?? "—"}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (!laps.length) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No per-lap data was saved. Re-upload the original session JSON to enable laps and graph data.</div>;
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-card text-[10px] uppercase text-muted-foreground"><tr><th className="px-3 py-2 text-left">Lap</th><th className="px-3 py-2 text-left">Lap time</th><th className="px-3 py-2 text-left">Fuel</th><th className="px-3 py-2 text-left">Tyre</th><th className="px-3 py-2 text-left">ERS</th></tr></thead>
        <tbody>{laps.map((lap: any, index: number) => (
          <tr key={index} className="border-t border-border/60"><td className="px-3 py-2 font-bold">{lap.lap ?? index + 1}</td><td className="px-3 py-2">{lap.lap_time || lap.lap_time_str || lap["lap-time-str"] || "—"}</td><td className="px-3 py-2 text-muted-foreground">{lap.fuel_kg != null ? `${lap.fuel_kg} kg` : "—"}</td><td className="px-3 py-2 text-muted-foreground">{lap.tyre || lap.compound || "—"}</td><td className="px-3 py-2 text-muted-foreground">{lap.ers != null ? lap.ers : lap.ers_deployed != null ? lap.ers_deployed : "—"}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
