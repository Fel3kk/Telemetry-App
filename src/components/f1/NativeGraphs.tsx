import { Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useMemo, type ReactNode } from "react";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";

type Props = { cat?: string };

function lapNumber(lap: any, index: number) {
  return Number(lap.lap ?? lap["lap-number"] ?? lap.lap_number ?? index + 1);
}

function lapTimeSeconds(lap: any) {
  const ms = Number(lap.lap_time_ms ?? lap.lap_time_in_ms ?? lap["lap-time-in-ms"]);
  if (Number.isFinite(ms) && ms > 0) return ms / 1000;
  const text = String(lap.lap_time || lap.lap_time_str || lap["lap-time-str"] || "");
  const match = text.match(/(?:(\d+):)?(\d+(?:\.\d+)?)/);
  if (!match) return null;
  return (match[1] ? Number(match[1]) * 60 : 0) + Number(match[2]);
}

export function NativeGraphs({ cat }: Props) {
  const { weekendSessions, loading } = useWeekendTelemetry();
  const session = useMemo(() => {
    const exact = cat ? weekendSessions.filter((row) => row.category === cat) : [];
    return exact.find((row) => row.category !== "Practice") ||
      weekendSessions.find((row) => row.category === "Race" || row.category === "Sprint") ||
      weekendSessions[0];
  }, [weekendSessions, cat]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading graphs...</div>;
  if (!session) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No session telemetry uploaded for this weekend.</div>;

  const laps = Array.isArray(session.lap_history) ? session.lap_history : [];
  if (!laps.length) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No per-lap telemetry was saved. Re-upload the original session JSON.</div>;

  const lapData = laps.map((lap: any, index: number) => {
    const damage = lap.damage || {};
    return {
      lap: lapNumber(lap, index),
      lapTime: lapTimeSeconds(lap),
      fl: Number(lap.fl_wear ?? lap.tyre_wear?.fl ?? damage.fl_tyre_wear ?? 0) || null,
      fr: Number(lap.fr_wear ?? lap.tyre_wear?.fr ?? damage.fr_tyre_wear ?? 0) || null,
      rl: Number(lap.rl_wear ?? lap.tyre_wear?.rl ?? damage.rl_tyre_wear ?? 0) || null,
      rr: Number(lap.rr_wear ?? lap.tyre_wear?.rr ?? damage.rr_tyre_wear ?? 0) || null,
      fuel: Number(lap.fuel_kg ?? lap.fuel ?? lap.fuel_remaining) || null,
      fuelUsed: Number(lap.fuel_used ?? lap.fuel_consumption ?? 0) || null,
      ersHarvest: Number(lap.ers_harvest_mj ?? lap.ers_harvest ?? lap.ers?.harvest_mj ?? 0) || null,
      ersDeploy: Number(lap.ers_deployed_mj ?? lap.ers_deploy_mj ?? lap.ers_deployed ?? lap.ers?.deployed_mj ?? 0) || null,
      s1: Number(lap.sector1_ms ?? lap.sector_1_ms ?? lap.sector1) || null,
      s2: Number(lap.sector2_ms ?? lap.sector_2_ms ?? lap.sector2) || null,
      s3: Number(lap.sector3_ms ?? lap.sector_3_ms ?? lap.sector3) || null,
    };
  });

  const pitLaps = new Set<number>();
  (session.stints || []).forEach((stint: any, index: number, list: any[]) => {
    if (index < list.length - 1) {
      const pitLap = Number(stint.end_lap ?? stint.endLap);
      if (pitLap > 0) pitLaps.add(pitLap);
    }
  });
  laps.forEach((lap: any, index: number) => {
    if (lap.pit || lap.in_pit || lap.pit_stop) pitLaps.add(lapNumber(lap, index));
  });

  const story = session.race_story || {};
  const scLaps = [story.safety_car_laps || [], story.sc_laps || []].flat().map(Number).filter(Boolean);
  const vscLaps = [story.virtual_safety_car_laps || [], story.vsc_laps || []].flat().map(Number).filter(Boolean);
  const faultLaps = laps.filter((lap: any) => lap.damage?.drs_fault || lap.damage?.ers_fault || lap.damage?.engine_fault || lap.damage?.gearbox_fault || lap.drs_fault || lap.ers_fault).map((lap: any, index: number) => lapNumber(lap, index));

  const chartCard = (title: string, subtitle: string, children: ReactNode) => (
    <section className="rounded-xl border border-border bg-card/50 p-4">
      <div className="mb-3 flex items-end justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-widest">{title}</h2>
        <span className="text-[10px] text-muted-foreground">{subtitle}</span>
      </div>
      <div className="h-64">{children}</div>
    </section>
  );

  return (
    <div className="space-y-4">
      {chartCard("Lap time", "Pit stops · SC · VSC · faults", (
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={lapData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
            <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
            {scLaps.map((lap) => <ReferenceArea key={`sc-${lap}`} x1={lap - 0.5} x2={lap + 0.5} fill="#eab308" fillOpacity={0.16} />)}
            {vscLaps.map((lap) => <ReferenceArea key={`vsc-${lap}`} x1={lap - 0.5} x2={lap + 0.5} fill="#f97316" fillOpacity={0.14} />)}
            <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(lap) => `L${lap}`} />
            <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(value) => `${Number(value).toFixed(1)}s`} />
            <Tooltip labelFormatter={(lap) => `Lap ${lap}`} formatter={(value: any) => [`${Number(value).toFixed(3)} s`, "Lap time"]} />
            {[...pitLaps].map((lap) => <ReferenceLine key={`pit-${lap}`} x={lap} stroke="#60a5fa" strokeDasharray="5 5" label={{ value: "PIT", fill: "#60a5fa", fontSize: 9, position: "insideTop" }} />)}
            {[...faultLaps].map((lap) => <ReferenceLine key={`fault-${lap}`} x={lap} stroke="#ef4444" strokeDasharray="2 4" />)}
            <Line type="monotone" dataKey="lapTime" stroke="#ef4444" strokeWidth={2.5} dot={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      ))}

      <div className="grid gap-4 lg:grid-cols-2">
        {chartCard("Tyre wear · 4 corners", "Warning 60% · Critical 80%", (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={lapData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
              <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <YAxis domain={[0, 100]} tick={{ fill: "#9ca3af", fontSize: 11 }} tickFormatter={(value) => `${value}%`} />
              <Tooltip />
              <ReferenceLine y={60} stroke="#f97316" strokeDasharray="4 4" />
              <ReferenceLine y={80} stroke="#ef4444" strokeDasharray="4 4" />
              <Line type="monotone" dataKey="fl" name="Front left" stroke="#60a5fa" strokeWidth={2} dot={false} connectNulls />
              <Line type="monotone" dataKey="fr" name="Front right" stroke="#22d3ee" strokeWidth={2} dot={false} connectNulls />
              <Line type="monotone" dataKey="rl" name="Rear left" stroke="#f97316" strokeWidth={2} dot={false} connectNulls />
              <Line type="monotone" dataKey="rr" name="Rear right" stroke="#eab308" strokeWidth={2} dot={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        ))}

        {chartCard("Fuel trajectory", "Remaining weight & use per lap", (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={lapData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
              <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <Tooltip />
              <Area type="monotone" dataKey="fuel" name="Fuel kg" stroke="#60a5fa" fill="#60a5fa" fillOpacity={0.14} />
              <Line type="monotone" dataKey="fuelUsed" name="Used / lap" stroke="#f97316" strokeWidth={2} dot={false} connectNulls />
            </ComposedChart>
          </ResponsiveContainer>
        ))}

        {chartCard("ERS energy balance", "Harvest vs deployment", (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={lapData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
              <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <Tooltip />
              <Area type="monotone" dataKey="ersHarvest" name="Harvest MJ" stroke="#22c55e" fill="#22c55e" fillOpacity={0.12} />
              <Line type="monotone" dataKey="ersDeploy" name="Deploy MJ" stroke="#a855f7" strokeWidth={2} dot={false} connectNulls />
            </ComposedChart>
          </ResponsiveContainer>
        ))}

        {chartCard("Sector progression", "S1 · S2 · S3 lap splits", (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={lapData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,.12)" strokeDasharray="3 3" />
              <XAxis dataKey="lap" tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <YAxis tick={{ fill: "#9ca3af", fontSize: 11 }} />
              <Tooltip />
              <Line type="monotone" dataKey="s1" name="Sector 1" stroke="#60a5fa" strokeWidth={2} dot={false} connectNulls />
              <Line type="monotone" dataKey="s2" name="Sector 2" stroke="#eab308" strokeWidth={2} dot={false} connectNulls />
              <Line type="monotone" dataKey="s3" name="Sector 3" stroke="#a855f7" strokeWidth={2} dot={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        ))}
      </div>
    </div>
  );
}
