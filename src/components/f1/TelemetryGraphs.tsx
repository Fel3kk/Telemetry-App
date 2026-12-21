import { useEffect, useMemo, useState } from "react";
import type { ChartConfiguration, Plugin } from "chart.js";
import { NativeChartCard } from "./NativeChartCard";
import { averageBounds, pitLinesPlugin, secondsToTime, telemetryStatusPlugin, timeToSeconds } from "@/lib/native-chart-utils";

const COLORS = ["#4ea0ff", "#ffc847", "#c084fc"];
const MAX_RIVALS = 3;

function numeric(value: unknown) { const n = Number(value); return Number.isFinite(n) ? n : null; }
function comparisonDataset(driver: any, laps: number[], label: string, color: string, read: (lap: any) => number | null) {
  const byLap = new Map(driver.lap_history.map((lap: any) => [Number(lap.lap), lap]));
  return { label: `${driver.name} · ${label}`, data: laps.map((lap) => read(byLap.get(lap))), borderColor: color, backgroundColor: `${color}22`, tension: .4, fill: false, spanGaps: false, borderWidth: 2, pointRadius: 1 };
}

export function TelemetryGraphs({ session }: { session: any }) {
  const laps: any[] = session.lap_history ?? [];
  const labels = laps.map((lap) => Number(lap.lap));
  const rivals = (session.other_driver_lap_histories ?? []).filter((driver: any) => driver?.lap_history?.length);
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { setSelected([]); }, [session.id]);
  const drivers = selected.map((name) => rivals.find((driver: any) => driver.name === name)).filter(Boolean);
  const mobile = typeof window !== "undefined" && window.innerWidth <= 640;
  const statusPlugin = useMemo(() => telemetryStatusPlugin(laps, mobile), [laps, mobile]);
  const pits = useMemo(() => pitLinesPlugin(laps.filter((lap) => Number(lap.pit_status) === 1).map((lap) => Number(lap.lap)), mobile), [laps, mobile]);
  const plugins = useMemo(() => [statusPlugin], [statusPlugin]);
  const fastestTimes = laps.map((lap) => Number(lap.sc_status) === 3 ? null : timeToSeconds(lap.lap_time));
  const validFastest = fastestTimes.filter((v): v is number => v != null);
  const fastest = validFastest.length ? Math.min(...validFastest) : null;
  const fastestLap = fastest == null ? null : labels[fastestTimes.indexOf(fastest)];

  const fastestPlugin = useMemo((): Plugin[] => fastest && fastestLap ? [{
    id: "fastestLapLine",
    afterDatasetsDraw(chart) {
      if (!chart.chartArea) return;
      const index = labels.indexOf(fastestLap);
      const x = chart.scales.x!.getPixelForValue(index);
      const { ctx, chartArea } = chart;
      ctx.save(); ctx.strokeStyle = "rgba(170,88,255,.95)"; ctx.fillStyle = "rgba(170,88,255,.95)"; ctx.lineWidth = 2; ctx.setLineDash([6,4]);
      ctx.beginPath(); ctx.moveTo(x,chartArea.top); ctx.lineTo(x,chartArea.bottom); ctx.stroke(); ctx.setLineDash([]);
      if (!mobile) { ctx.font = "11px sans-serif"; ctx.textAlign = x > chartArea.right - 180 ? "right" : "left"; ctx.fillText(`Fastest lap ${fastestLap}: ${secondsToTime(fastest)}`, x + (x > chartArea.right - 180 ? -5 : 5), chartArea.top + 15); }
      ctx.restore();
    },
  }] : [], [fastest, fastestLap, mobile]);

  const baseOptions = (time = false, y: Record<string, unknown> = {}) => ({
    responsive: true, maintainAspectRatio: false, interaction: { mode: "index" as const, intersect: false, axis: "x" as const },
    layout: { padding: mobile ? 5 : 10 },
    plugins: {
      legend: { position: mobile ? "bottom" as const : "top" as const, labels: { boxWidth: mobile ? 12 : 15, padding: mobile ? 8 : 15 } },
      tooltip: time ? { mode: "index" as const, intersect: false, callbacks: { label: (context: any) => `${context.dataset.label}: ${secondsToTime(context.parsed.y)}` } } : { mode: "index" as const, intersect: false },
    },
    scales: {
      x: { ticks: { font: { size: mobile ? 9 : 11 }, maxRotation: mobile ? 45 : 0, autoSkip: true, maxTicksLimit: mobile ? 8 : 12 }, grid: { display: !mobile } },
      y: { beginAtZero: !time, ticks: { font: { size: mobile ? 9 : 11 }, maxTicksLimit: mobile ? 5 : 8, ...(time ? { callback: (value: unknown) => secondsToTime(value) } : {}) }, grid: { color: "rgba(255,255,255,.065)" }, ...y },
    },
  });
  const config = (type: "line" | "bar", datasets: any[], time = false, y: Record<string, unknown> = {}): ChartConfiguration => ({ type, data: { labels, datasets }, options: baseOptions(time, y) as any });

  const lapValues = laps.map((lap) => timeToSeconds(lap.lap_time));
  const comparisonLapValues = drivers.flatMap((driver: any) => driver.lap_history.map((lap: any) => timeToSeconds(lap.lap_time)));
  const lapChart = useMemo(() => config("line", [
    { label: "Lap Time", data: lapValues, borderColor: "#667eea", backgroundColor: "rgba(102,126,234,.1)", tension: .4, fill: true, spanGaps: false },
    ...drivers.map((driver: any, index: number) => comparisonDataset(driver, labels, "lap time", COLORS[index]!, (lap) => timeToSeconds(lap?.lap_time))),
  ], true, { ...averageBounds([...lapValues, ...comparisonLapValues], .25, .5), ticks: { maxTicksLimit: 6, stepSize: .1, callback: (value: unknown) => secondsToTime(value) } }), [session.id, selected]);

  const pace = session.race_story?.pace_delta ?? [];
  const paceChart = useMemo((): ChartConfiguration => ({ type: "bar", data: { labels: pace.map((p: any) => p.lap), datasets: [{ label: "Δ vs field median (s)", data: pace.map((p: any) => Number(p.delta_ms) / 1000), backgroundColor: pace.map((p: any) => Number(p.delta_ms) < 0 ? "rgba(61,220,132,.85)" : "rgba(255,45,45,.85)"), borderWidth: 0 }] }, options: { ...baseOptions(), plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c: any) => `${c.parsed.y > 0 ? "+" : ""}${c.parsed.y.toFixed(3)} s vs median` } } }, scales: { x: { title: { display: true, text: "Lap" } }, y: { title: { display: true, text: "Δ seconds (− = faster)" }, grid: { color: (ctx: any) => ctx.tick.value === 0 ? "rgba(255,255,255,.5)" : "rgba(255,255,255,.16)" } } } } as any }), [session.id]);

  const fuelValues = [...laps.map((lap) => numeric(lap.fuel_kg)), ...drivers.flatMap((driver: any) => driver.lap_history.map((lap: any) => numeric(lap.fuel_kg)))];
  const fuelChart = useMemo(() => config("line", [
    { label: "Fuel Level", data: laps.map((lap) => numeric(lap.fuel_kg)), borderColor: "#ff6b6b", backgroundColor: "rgba(255,107,107,.1)", tension: .4, fill: true },
    ...drivers.map((driver: any, index: number) => comparisonDataset(driver, labels, "fuel", COLORS[index]!, (lap) => numeric(lap?.fuel_kg))),
  ], false, { ...averageBounds(fuelValues, .5, 2), ticks: { maxTicksLimit: 6, stepSize: .5 } }), [session.id, selected]);

  const consumption = laps.map((lap, index) => {
    const current = numeric(lap.fuel_kg) ?? 0;
    const previous = index === 0 ? Number(session.starting_fuel || current) : numeric(laps[index - 1]?.fuel_kg) ?? current;
    return Number(Math.max(0, previous - current).toFixed(2));
  });
  const consumptionSets = drivers.map((driver: any, index: number) => {
    let previous = Number(driver.starting_fuel || driver.lap_history[0]?.fuel_kg || 0);
    const byLap = new Map<number, number>();
    for (const lap of driver.lap_history) { const fuel = Number(lap.fuel_kg); if (Number.isFinite(fuel)) { byLap.set(Number(lap.lap), Number(Math.max(0, previous - fuel).toFixed(2))); previous = fuel; } }
    return { label: `${driver.name} · Fuel consumed`, data: labels.map((lap) => byLap.get(lap) ?? null), borderColor: COLORS[index]!, backgroundColor: `${COLORS[index]}22`, tension: .4, fill: false, spanGaps: false, borderWidth: 2 };
  });
  const consumptionChart = useMemo(() => config("line", [
    { label: "Fuel Consumed (kg)", data: consumption, borderColor: "#ffd93d", backgroundColor: "rgba(255,217,61,.1)", tension: .4, fill: true }, ...consumptionSets,
  ], false, { ...averageBounds([...consumption, ...consumptionSets.flatMap((set) => set.data)], .25, .5), ticks: { maxTicksLimit: 5, stepSize: .25 } }), [session.id, selected]);

  const wearColor = (value: unknown, base: string) => Number(value) >= 80 ? "#ff4545" : Number(value) >= 60 ? "#ff9f43" : base;
  const wearDataset = (label: string, key: string | null, color: string, dashed = false) => ({
    label, data: laps.map((lap) => key ? numeric(lap.tyre_wear?.[key]) : (() => { const values = Object.values(lap.tyre_wear ?? {}).map(Number).filter(Number.isFinite); return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; })()),
    borderColor: color, backgroundColor: `${color}22`, tension: .4, fill: false, borderWidth: 2, ...(dashed ? { borderDash: [6,4] } : {}),
    segment: { borderColor: (context: any) => wearColor(context.p1.parsed.y, color) }, pointBackgroundColor: (context: any) => wearColor(context.parsed.y, color),
  });
  const tyreChart = useMemo(() => config("line", [
    wearDataset("FL", "FL", "#51cf66"), wearDataset("FR", "FR", "#ffd43b"), wearDataset("RL", "RL", "#a78bfa"), wearDataset("RR", "RR", "#ff922b"), wearDataset("Average", null, "#f4f4f5", true),
    ...drivers.map((driver: any, index: number) => comparisonDataset(driver, labels, "average tyre wear", COLORS[index]!, (lap) => { const values = Object.values(lap?.tyre_wear ?? {}).map(Number).filter(Number.isFinite); return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; })),
  ], false, { min: 0, ticks: { stepSize: 20 }, title: { display: true, text: "Wear %" } }), [session.id, selected]);

  const sectors = ["s1", "s2", "s3"] as const;
  const sectorValues = [...laps.flatMap((lap) => sectors.map((key) => timeToSeconds(lap[key]))), ...drivers.flatMap((driver: any) => driver.lap_history.flatMap((lap: any) => sectors.map((key) => timeToSeconds(lap[key]))))];
  const sectorChart = useMemo(() => config("line", [
    ...sectors.map((key, index) => ({ label: key.toUpperCase(), data: laps.map((lap) => timeToSeconds(lap[key])), borderColor: ["rgba(102,126,234,.8)", "rgba(255,107,107,.8)", "rgba(81,207,102,.8)"][index], backgroundColor: "rgba(102,126,234,.1)", tension: .4, fill: false, spanGaps: false, borderWidth: 2 })),
    ...drivers.flatMap((driver: any, driverIndex: number) => sectors.map((key, sectorIndex) => ({ label: `${driver.name} · S${sectorIndex + 1}`, data: comparisonDataset(driver, labels, key, COLORS[driverIndex]!, (lap) => timeToSeconds(lap?.[key])).data, borderColor: COLORS[driverIndex]!, backgroundColor: `${COLORS[driverIndex]}22`, tension: .4, fill: false, spanGaps: false, borderWidth: 1.5, borderDash: [4,3] }))),
  ], true, { ...averageBounds(sectorValues, .25, 1), ticks: { maxTicksLimit: 4, stepSize: .25, callback: (value: unknown) => secondsToTime(value) } }), [session.id, selected]);

  const ersChart = useMemo(() => config("bar", [
    { label: "Deployed", data: laps.map((lap) => Number(lap.ers_deployed_j || 0) / 1e6), borderColor: "#667eea", backgroundColor: "rgba(102,126,234,.75)", borderWidth: 1 },
    { label: "Remaining", data: laps.map((lap) => Number(lap.ers_remaining_j || 0) / 1e6), borderColor: "#ff6b6b", backgroundColor: "rgba(255,107,107,.75)", borderWidth: 1 },
    ...drivers.flatMap((driver: any, index: number) => ["ers_deployed_j", "ers_remaining_j"].map((key, fieldIndex) => ({ label: `${driver.name} · ${fieldIndex ? "Remaining" : "Deployed"}`, data: labels.map((number) => { const lap = driver.lap_history.find((entry: any) => Number(entry.lap) === number); return lap ? Number(lap[key] || 0) / 1e6 : null; }), backgroundColor: `${COLORS[index]}${fieldIndex ? "55" : "aa"}`, borderColor: COLORS[index]!, borderWidth: 1 }))),
  ]), [session.id, selected]);

  if (!laps.length) return <div className="nt-empty">No lap-by-lap telemetry is stored for this session. Result summaries remain available in the other sections.</div>;
  return <div className="native-telemetry">
    <div className="nt-driver-choices" aria-label="Compare drivers on graphs">
      <span className="nt-info-label">Compare drivers</span>
      {rivals.map((driver: any) => { const index = selected.indexOf(driver.name); const active = index >= 0; return <button key={driver.name} type="button" className="nt-driver-choice" aria-pressed={active} disabled={!active && selected.length >= MAX_RIVALS} style={{ "--driver-color": COLORS[index >= 0 ? index : 0] } as any} onClick={() => setSelected((current) => active ? current.filter((name) => name !== driver.name) : [...current, driver.name])}>{driver.position ? `P${driver.position} · ` : ""}{driver.name}</button>; })}
      {!rivals.length && <span className="nt-info-label">No opponent lap history in this session.</span>}
    </div>
    <div className="nt-overlay-guide"><strong>Overlay guide</strong><span className="nt-overlay-item">SC / VSC / Red Flag shaded periods</span><span className="nt-overlay-item"><i className="nt-overlay-line" />Pit stop</span><span className="nt-overlay-item" style={{ color: "#ffb020" }}><i className="nt-overlay-line" />ERS</span><span className="nt-overlay-item" style={{ color: "#5ad1ff" }}><i className="nt-overlay-line" />DRS</span><span className="nt-overlay-item" style={{ color: "#ff5252" }}><i className="nt-overlay-line" />Engine</span><span className="nt-overlay-item" style={{ color: "#c084fc" }}><i className="nt-overlay-line" />Gearbox</span><span className="nt-overlay-item" style={{ color: "#9aff9a" }}><i className="nt-overlay-line" />Aero</span></div>
    <div className="nt-charts nt-metrics">
      <NativeChartCard id="lapTimesChart" title="Lap Times" config={lapChart} plugins={[...plugins, ...fastestPlugin]} />
      <NativeChartCard id="paceDeltaChart" title="Pace vs Field Median (Δ seconds)" config={paceChart} plugins={[pits]} />
      <NativeChartCard id="fuelChart" title="Fuel Level" config={fuelChart} plugins={[...plugins, ...fastestPlugin]} />
      <NativeChartCard id="fuelConsumptionChart" title="Fuel Consumed Per Lap" config={consumptionChart} plugins={[...plugins, ...fastestPlugin]} />
      <NativeChartCard id="ersChart" title="ERS Deployment" config={ersChart} plugins={plugins} wide />
      <NativeChartCard id="tireWearChart" title="Tyre Wear by Wheel & Average" config={tyreChart} plugins={[...plugins, ...fastestPlugin]} wide />
      <NativeChartCard id="sectorChart" title="Sector Times Comparison" config={sectorChart} plugins={[...plugins, ...fastestPlugin]} wide />
    </div>
  </div>;
}
