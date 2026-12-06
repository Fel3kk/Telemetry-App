import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Area, Bar, Legend, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { adaptNativeLaps } from "@/lib/native-lap-telemetry";
import { selectTelemetrySession, sessionLaps } from "@/lib/native-session-view";
import { TelemetrySessionPicker } from "./TelemetrySessionPicker";
import { Button } from "@/components/ui/button";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";

type Props = { cat?: string };
type GraphId = "lap-time" | "tyres" | "fuel" | "ers" | "sectors";

const GRAPH_IDS: GraphId[] = ["lap-time", "tyres", "fuel", "ers", "sectors"];
const STORAGE_KEY = "f1.native-graphs.open";
const initialOpen = () => Object.fromEntries(GRAPH_IDS.map((id) => [id, true])) as Record<GraphId, boolean>;
const axisTick = { fill: "var(--muted-foreground)", fontSize: 11 };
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
    <section className="telemetry-sheet">
      <Button variant="ghost"
        type="button"
        aria-expanded={open}
        aria-controls={`native-graph-${id}`}
        onClick={() => onToggle(id)}
        className="h-auto flex min-h-14 rounded-none w-full items-center justify-between gap-3 px-4 py-3 text-left whitespace-normal transition-colors hover:bg-accent/40"
      >
        <span>
          <span className="block text-sm font-bold uppercase tracking-widest">{title}</span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">{subtitle}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {open && <div id={`native-graph-${id}`} className="telemetry-plot h-72 px-2 pb-3 sm:h-80 sm:px-4">{children}</div>}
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

  const [selectedId, setSelectedId] = useState<string>();
  const session = useMemo(() => selectTelemetrySession(weekendSessions, cat, selectedId), [weekendSessions, cat, selectedId]);
  const lapData = useMemo(() => adaptNativeLaps(sessionLaps(session)).map((lap) => {
    const wear = [lap.fl, lap.fr, lap.rl, lap.rr];
    return { ...lap, averageWear: wear.every((value) => value != null) ? wear.reduce<number>((sum, value) => sum + (value ?? 0), 0) / 4 : null };
  }), [session]);
  const picker = <TelemetrySessionPicker sessions={weekendSessions} selected={session} onSelect={setSelectedId} />;

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading graphs...</div>;
  if (error && !weekendSessions.length) return picker;
  if (!session) return <>{picker}<div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No matching session uploaded for this weekend.</div></>;
  if (!lapData.length) return <>{picker}<div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">This saved session contains results only; no lap measurements are available.</div></>;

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
      {picker}
      <GraphCard id="lap-time" title="Lap time" subtitle="Pit stops · safety car · VSC · car faults" open={open["lap-time"]} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
            {[...scLaps].map((lap) => <ReferenceArea key={`sc-${lap}`} x1={lap - 0.5} x2={lap + 0.5} fill="var(--tyre-medium)" fillOpacity={0.16} />)}
            {[...vscLaps].map((lap) => <ReferenceArea key={`vsc-${lap}`} x1={lap - 0.5} x2={lap + 0.5} fill="var(--telemetry-orange)" fillOpacity={0.14} />)}
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={axisTick} tickFormatter={(value) => `${Number(value).toFixed(1)}s`} domain={["auto", "auto"]} />
            <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4, color: "var(--foreground)" }} labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} s`, "Lap time"]} />
            {[...pitLaps].map((lap) => <ReferenceLine key={`pit-${lap}`} x={lap} stroke="var(--telemetry-blue)" strokeDasharray="5 5" label={{ value: "PIT", fill: "var(--telemetry-blue)", fontSize: 9, position: "insideTop" }} />)}
            {faultLaps.map((lap) => <ReferenceLine key={`fault-${lap}`} x={lap} stroke="var(--replay-player)" strokeDasharray="2 4" label={{ value: "FAULT", fill: "var(--replay-player)", fontSize: 8, position: "insideBottom" }} />)}
            <Area isAnimationActive={false} fill="var(--replay-player)" fillOpacity={0.18} type="monotone" dataKey="lapTime" name="Lap time" stroke="var(--replay-player)" strokeWidth={2.5} dot={false} connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="tyres" title="Tyre wear" subtitle="Warning 60% · critical 80%" open={open.tyres} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis domain={[0, 100]} tick={axisTick} tickFormatter={(value) => `${value}%`} />
            <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4, color: "var(--foreground)" }} labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(1)}%`, "Wear"]} />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: 11 }} />
            <ReferenceLine y={60} stroke="var(--telemetry-orange)" strokeDasharray="4 4" label={{ value: "60%", fill: "var(--telemetry-orange)", fontSize: 9 }} />
            <ReferenceLine y={80} stroke="var(--replay-player)" strokeDasharray="4 4" label={{ value: "80%", fill: "var(--replay-player)", fontSize: 9 }} />
            <Line isAnimationActive={false} type="monotone" dataKey="fl" name="Front left" stroke="var(--telemetry-blue)" strokeWidth={2} dot={false} connectNulls={false} />
            <Line isAnimationActive={false} type="monotone" dataKey="fr" name="Front right" stroke="var(--replay-rival)" strokeWidth={2} dot={false} connectNulls={false} />
            <Line isAnimationActive={false} type="monotone" dataKey="rl" name="Rear left" stroke="var(--telemetry-orange)" strokeWidth={2} dot={false} connectNulls={false} />
            <Line isAnimationActive={false} type="monotone" dataKey="rr" name="Rear right" stroke="var(--tyre-medium)" strokeWidth={2} dot={false} connectNulls={false} />
            <Line isAnimationActive={false} type="monotone" dataKey="averageWear" name="Average" stroke="var(--foreground)" strokeWidth={2.5} strokeDasharray="5 3" dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="fuel" title="Fuel trajectory" subtitle="Remaining weight and consumption per lap" open={open.fuel} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={{ ...chartMargin, right: 0 }}>
            <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis yAxisId="fuel" tick={axisTick} tickFormatter={(value) => `${value}kg`} />
            <YAxis yAxisId="use" orientation="right" tick={axisTick} tickFormatter={(value) => `${value}kg`} />
            <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4, color: "var(--foreground)" }} labelFormatter={(lap) => `Lap ${lap}`} />
            <Area isAnimationActive={false} yAxisId="fuel" type="monotone" dataKey="fuel" name="Fuel remaining (kg)" stroke="var(--telemetry-blue)" fill="var(--telemetry-blue)" fillOpacity={0.18} connectNulls={false} />
            <Line isAnimationActive={false} yAxisId="use" type="monotone" dataKey="fuelUsed" name="Fuel used / lap (kg)" stroke="var(--telemetry-orange)" strokeWidth={2} dot={false} connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="ers" title="ERS energy balance" subtitle="MGU-K / MGU-H harvest vs deployment · MJ" open={open.ers} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={axisTick} tickFormatter={(value) => `${value} MJ`} />
            <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4, color: "var(--foreground)" }} labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} MJ`, "Energy"]} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar isAnimationActive={false} dataKey="ersHarvest" name="Harvested" fill="var(--tyre-intermediate)" maxBarSize={18} />
            <Bar isAnimationActive={false} dataKey="ersDeploy" name="Deployed" fill="var(--telemetry-violet)" maxBarSize={18} />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>

      <GraphCard id="sectors" title="Sector progression" subtitle="S1 · S2 · S3 in seconds" open={open.sectors} onToggle={toggle}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={chartMargin}>
            <CartesianGrid stroke="var(--telemetry-grid)" vertical={true} />
            <XAxis dataKey="lap" tick={axisTick} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={axisTick} tickFormatter={(value) => `${Number(value).toFixed(1)}s`} domain={["auto", "auto"]} />
            <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--telemetry-grid)", borderRadius: 4, color: "var(--foreground)" }} labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} s`, "Sector"]} />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: 11 }} />
            <Area isAnimationActive={false} fill="var(--telemetry-blue)" fillOpacity={0.10} type="monotone" dataKey="s1" name="Sector 1" stroke="var(--telemetry-blue)" strokeWidth={2} dot={false} connectNulls={false} />
            <Area isAnimationActive={false} fill="var(--tyre-medium)" fillOpacity={0.10} type="monotone" dataKey="s2" name="Sector 2" stroke="var(--tyre-medium)" strokeWidth={2} dot={false} connectNulls={false} />
            <Area isAnimationActive={false} fill="var(--telemetry-violet)" fillOpacity={0.10} type="monotone" dataKey="s3" name="Sector 3" stroke="var(--telemetry-violet)" strokeWidth={2} dot={false} connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </GraphCard>
    </div>
  );
}
