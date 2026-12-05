import { useEffect, useMemo, useState } from "react";
import { fetchSessions, trackSlug, type Session } from "@/lib/f1-shell";

type Props = { season: number; track: string; cat?: string; view: string };

export function NativeSessionData({ season, track, cat, view }: Props) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    fetchSessions(season).then((rows) => { if (!cancelled) setSessions(rows); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [season]);

  const weekend = useMemo(() => sessions.filter((row) => trackSlug(row.track_name) === track), [sessions, track]);
  const session = useMemo(() => {
    if (view === "quali-results") return weekend.find((row) => row.category === "Qualifying") || weekend.find((row) => row.category === "Sprint Shootout");
    return cat ? weekend.find((row) => row.category === cat) || weekend[0] : weekend[0];
  }, [weekend, cat, view]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading session data...</div>;
  if (!session) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No {view === "quali-results" ? "qualifying" : "session"} data uploaded for this weekend.</div>;

  if (view === "quali-results") {
    const results = [...(session.results || [])].sort((a: any, b: any) => Number(a.position) - Number(b.position));
    return (
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-card text-[10px] uppercase text-muted-foreground"><tr><th className="px-3 py-2 text-left">Pos</th><th className="px-3 py-2 text-left">Driver</th><th className="px-3 py-2 text-left">Q1</th><th className="px-3 py-2 text-left">Q2</th><th className="px-3 py-2 text-left">Q3</th><th className="px-3 py-2 text-left">Best</th></tr></thead>
          <tbody>{results.map((entry: any, index: number) => (
            <tr key={`${entry.name}-${index}`} className="border-t border-border/60"><td className="px-3 py-3 font-black text-primary">P{entry.position ?? "—"}</td><td className="px-3 py-3 font-bold">{entry.name}</td><td className="px-3 py-3 text-muted-foreground">{entry.q1 || "—"}</td><td className="px-3 py-3 text-muted-foreground">{entry.q2 || "—"}</td><td className="px-3 py-3 text-muted-foreground">{entry.q3 || "—"}</td><td className="px-3 py-3">{entry.best_lap || "—"}</td></tr>
          ))}</tbody>
        </table>
      </div>
    );
  }

  const laps = Array.isArray(session.lap_history) ? session.lap_history : [];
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
