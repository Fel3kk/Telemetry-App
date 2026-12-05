import { useEffect, useState } from "react";
import { fetchSessions, isRaceResultSession, roundOrder, titleCaseTrack, trackSlug, type Session } from "@/lib/f1-shell";
import { computeConstructorStandings, computeStandings } from "@/lib/f1-stats";
import { canonicalTeam } from "@/lib/driver-identity";

export function NativeStandings({ season }: { season: number }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchSessions(season).then((rows) => { if (!cancelled) setSessions(rows); }).catch((cause) => { if (!cancelled) setError(cause?.message || "Failed to load standings"); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [season]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading standings...</div>;
  if (error) return <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">{error}</div>;
  const drivers = computeStandings(sessions);
  const constructors = computeConstructorStandings(sessions);
  const scoringSessions = sessions
    .filter((session) => isRaceResultSession(session))
    .sort((a, b) => {
      const rounds = roundOrder(sessions);
      const roundDiff = (rounds.get(trackSlug(a.track_name)) ?? 999) - (rounds.get(trackSlug(b.track_name)) ?? 999);
      if (roundDiff !== 0) return roundDiff;
      return String(a.created_at).localeCompare(String(b.created_at));
    });
  if (!drivers.length) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No race or sprint results for Season {season}.</div>;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,.65fr)]">
      <section className="overflow-x-auto rounded-xl border border-border">
        <div className="border-b border-border px-4 py-3 text-sm font-bold uppercase tracking-widest">Driver championship</div>
        <table className="w-full text-sm">
          <thead className="bg-card text-[10px] uppercase text-muted-foreground">
            <tr>
              <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left">Pos</th>
              <th className="sticky left-10 z-10 min-w-44 bg-card px-3 py-2 text-left">Driver</th>
              {scoringSessions.map((session, roundIndex) => (
                <th key={session.id || `${session.track_name}-${roundIndex}`} className="min-w-12 px-1 py-2 text-center" title={`${titleCaseTrack(session.track_name)}${session.category === "Sprint" ? " Sprint" : ""}`}>
                  R{roundIndex + 1}
                </th>
              ))}
              <th className="px-3 py-2 text-right">Pts</th>
            </tr>
          </thead>
          <tbody>{drivers.map((driver, index) => {
            const positions = scoringSessions.map((session) => {
              const entry = (session.race_story?.classification || []).find((row: any) => String(row.name || "").toUpperCase() === driver.name);
              if (!entry) return "—";
              const status = String(entry.status || "").toUpperCase();
              if (entry.is_dnf === true || (status && !/FINISHED|ACTIVE/.test(status))) return "DNF";
              return entry.position ? `P${entry.position}` : "—";
            });
            return (
              <tr key={driver.name} className="border-t border-border/60">
                <td className="sticky left-0 z-[1] bg-card px-3 py-3 font-black text-primary">{index + 1}</td>
                <td className="sticky left-10 z-[1] min-w-44 bg-card px-3 py-3">
                  <div className="font-bold">{driver.name}</div>
                  <div className="text-[10px] uppercase text-muted-foreground">{canonicalTeam(driver.team) || "Unassigned"}</div>
                </td>
                {positions.map((position, roundIndex) => (
                  <td key={`${roundIndex}-${position}`} className="border-l border-border/50 px-1 py-3 text-center font-mono text-xs font-bold">
                    <span className={position === "DNF" ? "text-red-400" : position === "P1" ? "text-yellow-400" : position.startsWith("P") ? "text-foreground" : "text-muted-foreground"}>{position}</span>
                  </td>
                ))}
                <td className="border-l border-border/50 px-3 py-3 text-right text-lg font-black">{driver.points}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </section>
      <section className="overflow-hidden rounded-xl border border-border">
        <div className="border-b border-border px-4 py-3 text-sm font-bold uppercase tracking-widest">Constructor championship</div>
        {constructors.map((constructor, index) => (
          <div key={constructor.team} className="grid grid-cols-[40px_1fr_auto] items-center gap-2 border-b border-border/60 px-3 py-3 last:border-0">
            <div className="font-black text-primary">{index + 1}</div>
            <div className="font-bold">{constructor.team}</div>
            <div className="text-right"><div className="text-lg font-black">{constructor.points}</div><div className="text-[10px] uppercase text-muted-foreground">{constructor.wins} wins · {constructor.podiums} podiums</div></div>
          </div>
        ))}
      </section>
    </div>
  );
}
