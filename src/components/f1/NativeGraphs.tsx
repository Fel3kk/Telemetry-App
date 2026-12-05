import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { adaptNativeLaps } from "@/lib/native-lap-telemetry";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";

type Props = { cat?: string };
type GraphId = "lap-time" | "tyres" | "fuel" | "ers" | "sectors";

const GRAPH_IDS: GraphId[] = ["lap-time", "tyres", "fuel", "ers", "sectors"];
const STORAGE_KEY = "f1.native-graphs.open";
const initialOpen = () => Object.fromEntries(GRAPH_IDS.map((id) => [id, true])) as Record<GraphId, boolean>;
const axisTick = { fill: "#9ca3af", fontSize: 11 };
const chartMargin = { top: 12, right: 8, bottom: 8, left: -12 };

function GraphCard({ id, title, subtitle, open, onToggle, children }: {
  id: GraphId;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: (id: GraphId) => void;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card/50">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`native-graph-${id}`}
        onClick={() => onToggle(id)}
        className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/40"
      >
        <span>
          <span className="block text-sm font-bold uppercase tracking-widest">{title}</span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">{subtitle}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div id={`native-graph-${id}`} className="h-64 px-2 pb-3 sm:h-72 sm:px-4">{children}</div>}
    </section>
  );
}

export function NativeGraphs({ cat }: Props) {
  const { weekendSessions, loading, error } = useWeekendTelemetry();
  const [open, setOpen] = useState<Record<GraphId, boolean>>(initialOpen);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && typeof saved === "object") setOpen((current) => ({ ...current, ...saved }));
    } catch {
      // Keep every graph open when saved preferences cannot be read.
    }
  }, []);

  const session = useMemo(() => {
    const exact = cat ? weekendSessions.filter((row) => row.category === cat) : [];
    return exact.find((row) => row.category !== "Practice") ||
      weekendSessions.find((row) => row.category === "Race" || row.category === "Sprint") ||
      weekendSessions[0];
  }, [weekendSessions, cat]);

  const lapData = useMemo(() => adaptNativeLaps(session?.lap_history), [session?.lap_history]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading graphs...</div>;
  if (error) return <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{error}</div>;
  if (!session) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No session telemetry uploaded for this weekend.</div>;
  if (!lapData.length) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No per-lap telemetry was saved. Re-upload the original session JSON.</div>;

  const toggle = (id: GraphId) => {
    setOpen((current) => {
      const next = { ...current, [id]: !current[id] };
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* Preferences are optional. */ }
      return next;
    });
  };

  const pitLaps = new Set(lapData.filter((lap) => lap.pitStatus > 0).map((lap) => lap.lap));
  (session.stints || []).forEach((raw: any, index: number, list: any[]) => {
    if (index >= list.length - 1) return;
    const pitLap = Number(raw.end_lap ?? raw.endLap ?? raw["end-lap"]);
    if (pitLap > 0) pitLaps.add(pitLap);
  });

  const story = session.race_story || {};
  const scLaps = new Set<number>([...(story.safety_car_laps || []), ...(story.sc_laps || [])].map(Number).filter(Boolean));
  const vscLaps = new Set<number>([...(story.virtual_safety_car_laps || []), ...(story.vsc_laps || [])].map(Number).filter(Boolean));
  lapData.forEach((lap) => {
    if (lap.scStatus === 2) vscLaps.add(lap.lap);
    else if (lap.scStatus > 0) scLaps.add(lap.lap);
  });
  const faultLaps = lapData.filter((lap) => lap.faults.length > 0).map((lap) => lap.lap);

  return (
    <div className="space-y-4">
      <GraphCard id="lap-time" title="Lap time" subtitle="Pit stops · safety car · VSC · car faults" open={open["lap-time"]} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
            {[...scLaps].map((lap) => <ReferenceArea key={`sc-${lap}`} x1={lap - 0.5} x2={lap + 0.5} fill="#eab308" fillOpacity={0.16} />)}
            {[...vscLaps].map((lap) => <ReferenceArea key={`vsc-${lap}`} x1={lap - 0.5} x2={lap + 0.5} fill="#f97316" fillOpacity={0.14} />)}
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={axisTick} tickFormatter={(value) => `${Number(value).toFixed(1)}s`} domain={["auto", "auto"]} />
            <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} s`, "Lap time"]} />
            {[...pitLaps].map((lap) => <ReferenceLine key={`pit-${lap}`} x={lap} stroke="#60a5fa" strokeDasharray="5 5" label={{ value: "PIT", fill: "#60a5fa", fontSize: 9, position: "insideTop" }} />)}
            {faultLaps.map((lap) => <ReferenceLine key={`fault-${lap}`} x={lap} stroke="#ef4444" strokeDasharray="2 4" label={{ value: "FAULT", fill: "#ef4444", fontSize: 8, position: "insideBottom" }} />)}
            <Line type="monotone" dataKey="lapTime" name="Lap time" stroke="#ef4444" strokeWidth={2.5} dot={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="tyres" title="Tyre wear · 4 corners" subtitle="Warning 60% · critical 80%" open={open.tyres} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis domain={[0, 100]} tick={axisTick} tickFormatter={(value) => `${value}%`} />
            <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(1)}%`, "Wear"]} />
            <ReferenceLine y={60} stroke="#f97316" strokeDasharray="4 4" label={{ value: "60%", fill: "#f97316", fontSize: 9 }} />
            <ReferenceLine y={80} stroke="#ef4444" strokeDasharray="4 4" label={{ value: "80%", fill: "#ef4444", fontSize: 9 }} />
            <Line type="monotone" dataKey="fl" name="Front left" stroke="#60a5fa" strokeWidth={2} dot={false} connectNulls />
            <Line type="monotone" dataKey="fr" name="Front right" stroke="#22d3ee" strokeWidth={2} dot={false} connectNulls />
            <Line type="monotone" dataKey="rl" name="Rear left" stroke="#f97316" strokeWidth={2} dot={false} connectNulls />
            <Line type="monotone" dataKey="rr" name="Rear right" stroke="#eab308" strokeWidth={2} dot={false} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="fuel" title="Fuel trajectory" subtitle="Remaining weight and consumption per lap" open={open.fuel} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={{ ...chartMargin, right: 0 }}>
            <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis yAxisId="fuel" tick={axisTick} tickFormatter={(value) => `${value}kg`} />
            <YAxis yAxisId="use" orientation="right" tick={axisTick} tickFormatter={(value) => `${value}kg`} />
            <Tooltip labelFormatter={(lap) => `Lap ${lap}`} />
            <Area yAxisId="fuel" type="monotone" dataKey="fuel" name="Fuel remaining (kg)" stroke="#60a5fa" fill="#60a5fa" fillOpacity={0.14} connectNulls />
            <Line yAxisId="use" type="monotone" dataKey="fuelUsed" name="Fuel used / lap (kg)" stroke="#f97316" strokeWidth={2} dot={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="ers" title="ERS energy balance" subtitle="MGU-K / MGU-H harvest vs deployment · MJ" open={open.ers} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={axisTick} tickFormatter={(value) => `${value} MJ`} />
            <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} MJ`, "Energy"]} />
            <Area type="monotone" dataKey="ersHarvest" name="Total harvested" stroke="#22c55e" fill="#22c55e" fillOpacity={0.12} connectNulls />
            <Line type="monotone" dataKey="ersHarvestMguk" name="MGU-K harvested" stroke="#14b8a6" strokeWidth={1.5} strokeDasharray="4 3" dot={false} connectNulls />
            <Line type="monotone" dataKey="ersHarvestMguh" name="MGU-H harvested" stroke="#84cc16" strokeWidth={1.5} strokeDasharray="4 3" dot={false} connectNulls />
            <Line type="monotone" dataKey="ersDeploy" name="Deployed" stroke="#a855f7" strokeWidth={2.5} dot={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="sectors" title="Sector progression" subtitle="S1 · S2 · S3 in seconds" open={open.sectors} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={axisTick} tickFormatter={(value) => `${Number(value).toFixed(1)}s`} domain={["auto", "auto"]} />
            <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} s`, "Sector"]} />
            <Line type="monotone" dataKey="s1" name="Sector 1" stroke="#60a5fa" strokeWidth={2} dot={false} connectNulls />
            <Line type="monotone" dataKey="s2" name="Sector 2" stroke="#eab308" strokeWidth={2} dot={false} connectNulls />
            <Line type="monotone" dataKey="s3" name="Sector 3" stroke="#a855f7" strokeWidth={2} dot={false} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </GraphCard>
    </div>
  );
}
