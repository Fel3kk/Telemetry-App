import { Suspense, useEffect, useMemo, useState } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { getActiveCareer } from "@/lib/career";
import { comparisonDetailQuery, comparisonSessionsQuery } from "@/lib/telemetry-comparison-queries";
import { comparisonDrivers, compareLaps, COMPARISON_METRICS, type Metric } from "@/lib/telemetry-comparison";
import { canonicalTeam, driverMatches } from "@/lib/driver-identity";

export function TelemetryComparison(props: { season: number; track: string; cat?: string }) {
  const [owner, setOwner] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => { if (active) { setOwner(data.session?.user.id ?? null); setReady(true); } });
    return () => { active = false; };
  }, []);
  if (!ready) return <p role="status">Loading saved telemetry…</p>;
  if (!owner) return <p className="text-muted-foreground">Sign in to compare your saved telemetry.</p>;
  return <Suspense fallback={<p role="status">Loading saved sessions…</p>}><ComparisonPanel {...props} owner={owner} /></Suspense>;
}

function ComparisonPanel({ season, track, cat, owner }: { season: number; track: string; cat?: string; owner: string }) {
  const career = getActiveCareer();
  const { data: allSessions } = useSuspenseQuery(comparisonSessionsQuery(season, track, career, owner));
  const sessions = allSessions.filter((s) => /sprint|shootout/i.test(`${s.category} ${s.session_type}`) === (cat === "Sprint"));
  const [selected, setSelected] = useState("");
  const sessionId = sessions.find((s) => s.id === selected)?.id ?? sessions.find((s) => /race/i.test(s.category))?.id ?? sessions[0]?.id ?? "";
  const detail = useQuery(comparisonDetailQuery(sessionId, owner, career));
  const [rivalName, setRivalName] = useState("");
  const [metric, setMetric] = useState<Metric>("lap_time");
  const [cleanOnly, setCleanOnly] = useState(false);
  const drivers = useMemo(() => detail.data ? comparisonDrivers(detail.data) : [], [detail.data]);
  const player = drivers.find((d) => driverMatches(d.name, detail.data?.driver_name));
  const rivals = drivers.filter((d) => d !== player);
  const rival = rivals.find((d) => d.name === rivalName) ?? rivals[0];
  const rows = useMemo(() => player && rival ? compareLaps(player, rival, metric, cleanOnly) : [], [player, rival, metric, cleanOnly]);
  const paired = rows.filter((r) => r.delta != null);
  const average = paired.length ? paired.reduce((sum, r) => sum + (r.delta ?? 0), 0) / paired.length : null;
  const unit = COMPARISON_METRICS.find((m) => m.key === metric)?.unit ?? "";
  const format = (v: number | null) => v == null ? "—" : v.toFixed(unit === "s" ? 3 : 2);
  if (!sessions.length) return <p className="text-muted-foreground">No sessions uploaded for this weekend.</p>;
  return <section className="min-w-0 space-y-4" aria-label="Telemetry comparison">
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="min-w-0 text-xs text-muted-foreground">Session<select aria-label="Comparison session" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-foreground" value={sessionId} onChange={(e) => { setSelected(e.target.value); setRivalName(""); }}>
        {sessions.map((s) => <option key={s.id} value={s.id}>{s.session_type || s.category}</option>)}
      </select></label>
      <label className="min-w-0 text-xs text-muted-foreground">Rival<select aria-label="Comparison rival" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-foreground" value={rival?.name ?? ""} onChange={(e) => setRivalName(e.target.value)}>
        {rivals.map((d) => <option key={d.name} value={d.name}>{d.name}{d.team ? ` · ${canonicalTeam(d.team)}` : ""}</option>)}
      </select></label>
      <label className="min-w-0 text-xs text-muted-foreground">Metric<select aria-label="Comparison metric" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-foreground" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
        {COMPARISON_METRICS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
      </select></label>
    </div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cleanOnly} onChange={(e) => setCleanOnly(e.target.checked)} className="size-4 accent-primary" />Exclude pit and safety-car laps</label>
    {detail.isPending ? <p role="status">Loading session telemetry…</p> : detail.isError ? <div role="alert" className="flex items-center gap-3 text-destructive">Session could not load.<Button variant="outline" onClick={() => detail.refetch()}><RefreshCw />Retry</Button></div> : !player || !rival ? <p className="text-muted-foreground">This session has no saved lap telemetry for a player and rival pair.</p> : <>
      <div className="flex flex-wrap justify-between gap-2 border-y border-border py-3 text-sm">
        <span className="text-replay-player">You · {player.name}</span><span className="text-replay-rival">{rival.name}</span>
        <span className="font-mono">Average Δ {format(average)} {unit} · {paired.length} paired laps</span>
      </div>
      {rows.some((r) => r.player != null || r.rival != null) ? <div className="h-72 w-full min-w-0" aria-label="Comparison chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
        <CartesianGrid stroke="var(--border)" /><XAxis dataKey="lap" stroke="var(--muted-foreground)" tickLine={false} /><YAxis width={62} domain={["auto", "auto"]} stroke="var(--muted-foreground)" tickLine={false} />
        <Tooltip contentStyle={{ background: "var(--popover)", borderColor: "var(--border)", color: "var(--foreground)" }} labelFormatter={(v) => `Lap ${v}`} formatter={(v: number) => `${v.toFixed(3)} ${unit}`} />
        {metric === "delta" && <Area dataKey="delta" name="You − rival" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.2} isAnimationActive={false} connectNulls={false} />}
        {metric !== "delta" && <Area dataKey="player" name="You" stroke="var(--replay-player)" fill="var(--replay-player)" fillOpacity={0.15} isAnimationActive={false} connectNulls={false} />}
        {metric !== "delta" && <Area dataKey="rival" name={rival.name} stroke="var(--replay-rival)" fill="var(--replay-rival)" fillOpacity={0.15} isAnimationActive={false} connectNulls={false} />}
      </AreaChart></ResponsiveContainer></div> : <p className="text-muted-foreground">This metric was not recorded in this session.</p>}
      <div className="max-h-96 overflow-auto border-y border-border"><table className="w-full text-right text-xs tabular-nums"><thead className="sticky top-0 bg-background text-muted-foreground"><tr><th className="p-3 text-left">Lap</th><th className="p-3">You ({unit})</th><th className="p-3">Rival ({unit})</th><th className="p-3">Δ ({unit})</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.lap} className="border-t border-border"><td className="p-3 text-left">{r.lap}{r.playerPit || r.rivalPit ? " · Pit" : ""}{r.excluded ? " · Excluded" : ""}</td><td className="p-3 text-replay-player">{format(r.player)}</td><td className="p-3 text-replay-rival">{format(r.rival)}</td><td className="p-3 font-mono">{r.delta != null && r.delta > 0 ? "+" : ""}{format(r.delta)}</td></tr>)}
      </tbody></table></div>
    </>}
  </section>;
}