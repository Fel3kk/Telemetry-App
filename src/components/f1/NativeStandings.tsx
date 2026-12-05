import { isRaceResultSession, roundOrder, titleCaseTrack, trackSlug } from "@/lib/f1-shell";
import { RACE_POINTS, SPRINT_POINTS, computeConstructorStandings, computeStandings } from "@/lib/f1-stats";
import { canonicalTeam } from "@/lib/driver-identity";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export function NativeStandings({ season }: { season: number }) {
  const { seasonSessions: sessions, loading, error } = useWeekendTelemetry();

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

  const cumulative = new Map<string, number>();
  const progressRows = [{ round: "Start", ...Object.fromEntries(drivers.map((driver) => [driver.name, 0])) }];
  const positionRows = [{ round: "Start", ...Object.fromEntries(drivers.map((driver, index) => [driver.name, index + 1])) }];
  scoringSessions.forEach((session, roundIndex) => {
    const table = isRaceResultSession(session) === "Sprint" ? SPRINT_POINTS : RACE_POINTS;
    (session.race_story?.classification || []).forEach((entry: any) => {
      const name = String(entry.name || "").toUpperCase();
      if (!name) return;
      const status = String(entry.status || "").toUpperCase();
      const dnf = entry.is_dnf === true || (status && !/FINISHED|ACTIVE/.test(status));
      const position = Number(entry.position) || 0;
      cumulative.set(name, (cumulative.get(name) || 0) + (dnf ? 0 : table[position] || 0));
    });
    const pointsRank = [...drivers].sort((a, b) => (cumulative.get(b.name) || 0) - (cumulative.get(a.name) || 0));
    const pointsRow: Record<string, string | number> = { round: `R${roundIndex + 1}` };
    const positionRow: Record<string, string | number> = { round: `R${roundIndex + 1}` };
    pointsRank.forEach((driver, rankIndex) => {
      pointsRow[driver.name] = cumulative.get(driver.name) || 0;
      positionRow[driver.name] = rankIndex + 1;
    });
    progressRows.push(pointsRow);
    positionRows.push(positionRow);
  });
  const progressDrivers = [...drivers].sort((a, b) => b.points - a.points).slice(0, 8);
  const progressColors = ["#ef4444", "#3b82f6", "#22c55e", "#eab308", "#a855f7", "#f97316", "#14b8a6", "#ec4899"];

  return (
    <div className="space-y-4">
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
              <th className="px-3 py-2 text-right">Gain/Loss</th>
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
            const positionDelta = scoringSessions.reduce((total, session) => {
              const entry = (session.race_story?.classification || []).find((row: any) => String(row.name || "").toUpperCase() === driver.name);
              const gridEntry = (session.race_story?.starting_grid || []).find((row: any) => String(row.name || "").toUpperCase() === driver.name);
              if (!entry || !gridEntry || !Number(entry.position) || !Number(gridEntry.position)) return total;
              return total + (Number(gridEntry.position) - Number(entry.position));
            }, 0);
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
                <td className="px-3 py-3 text-right font-mono text-xs font-bold">
                  <span className={positionDelta > 0 ? "text-emerald-400" : positionDelta < 0 ? "text-red-400" : "text-muted-foreground"}>
                    {positionDelta > 0 ? `▲ +${positionDelta}` : positionDelta < 0 ? `▼ ${positionDelta}` : "—"}
                  </span>
                </td>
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
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-xl border border-border bg-card/50 p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Cumulative points</h2>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={progressRows} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
              <XAxis dataKey="round" tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <Tooltip />
              {progressDrivers.map((driver, index) => (
                <Line key={driver.name} type="monotone" dataKey={driver.name} stroke={progressColors[index]} strokeWidth={2} dot={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="rounded-xl border border-border bg-card/50 p-4">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest">Championship position</h2>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={positionRows} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.08)" strokeDasharray="3 3" />
              <XAxis dataKey="round" tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <YAxis reversed allowDecimals={false} domain={[1, Math.max(3, progressDrivers.length)]} tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(value) => `P${value}`} />
              <Tooltip formatter={(value: any) => [`P${value}`, "Position"]} />
              {progressDrivers.map((driver, index) => (
                <Line key={driver.name} type="stepAfter" dataKey={driver.name} stroke={progressColors[index]} strokeWidth={2} dot={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
    </div>
  );
}
