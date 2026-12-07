import type { Plugin } from "chart.js";

export function timeToSeconds(value: unknown): number | null {
  if (value == null || value === "") return null;
  const match = String(value).trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const seconds = Number(match[1] ?? 0) * 60 + Number(match[2]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export function secondsToTime(value: unknown): string {
  const total = Number(value);
  if (!Number.isFinite(total)) return "—";
  const minutes = Math.floor(total / 60);
  const seconds = (total - minutes * 60).toFixed(3).padStart(6, "0");
  return `${minutes}:${seconds}`;
}

export const roundDownTo = (value: number, step: number) => Math.floor(value / step) * step;
export const roundUpTo = (value: number, step: number) => Math.ceil(value / step) * step;

export function averageBounds(values: Array<number | null | undefined>, step: number, minimumPadding: number) {
  const valid = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (!valid.length) return {};
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const variance = valid.reduce((sum, value) => sum + (value - mean) ** 2, 0) / valid.length;
  const padding = Math.max(minimumPadding, Math.sqrt(variance) * 1.5);
  return { min: roundDownTo(Math.max(0, mean - padding), step), max: roundUpTo(mean + padding, step) };
}

export function safetyCarPeriods(laps: any[]) {
  const clean = laps.filter((lap) => Number(lap.sc_status || 0) === 0 && Number(lap.pit_status || 0) === 0 && Number(lap.lap) > 1)
    .map((lap) => timeToSeconds(lap.lap_time)).filter((v): v is number => v != null);
  const sorted = [...clean].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : null;
  const periods: any[] = [];
  let i = 0;
  while (i < laps.length) {
    const status = Number(laps[i].sc_status || 0);
    if (!status) { i++; continue; }
    let j = i;
    while (j + 1 < laps.length && Number(laps[j + 1].sc_status || 0) === status) j++;
    let startOffset = -0.5, endOffset = 0.5;
    const first = timeToSeconds(laps[i].lap_time), last = timeToSeconds(laps[j].lap_time);
    if (median && first && first - median < 8) startOffset = 0;
    if (median && last && last - median < 8 && j !== i) endOffset = 0;
    periods.push({ status, firstLap: Number(laps[i].lap), lastLap: Number(laps[j].lap), startOffset, endOffset, label: status === 3 ? "RED" : status === 2 ? "VSC" : "SC" });
    i = j + 1;
  }
  return periods;
}

export function telemetryStatusPlugin(laps: any[], mobile: boolean): Plugin {
  return {
    id: "telemetryStatus",
    beforeDraw(chart) {
      const { ctx, chartArea, scales: { x } } = chart;
      if (!chartArea || !laps.length) return;
      const labels = chart.data.labels ?? [];
      const width = x.width / laps.length;
      const pixelForLap = (lap: number) => {
        const index = labels.findIndex((value) => Number(value) === lap);
        return x.getPixelForValue(index >= 0 ? index : lap);
      };
      const colors: Record<number, string> = { 1: "rgba(173,216,230,0.22)", 2: "rgba(255,215,0,0.18)", 3: "rgba(255,60,60,0.22)" };
      const borders: Record<number, string> = { 1: "rgba(120,180,230,0.55)", 2: "rgba(255,200,0,0.55)", 3: "rgba(255,80,80,0.7)" };
      ctx.save();
      for (const period of safetyCarPeriods(laps)) {
        const left = pixelForLap(period.firstLap) + period.startOffset * width;
        const right = pixelForLap(period.lastLap) + period.endOffset * width;
        const w = Math.max(2, right - left);
        ctx.fillStyle = colors[period.status]!;
        ctx.fillRect(left, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.strokeStyle = borders[period.status]!;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(left, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.setLineDash([]);
        if (!mobile) {
          ctx.fillStyle = "rgba(255,255,255,0.95)";
          ctx.font = "10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`${period.label} L${period.firstLap}${period.firstLap === period.lastLap ? "" : `–${period.lastLap}`}`, (left + right) / 2, chartArea.top + 12);
        }
      }
      for (const lap of laps) {
        const xPos = pixelForLap(Number(lap.lap));
        if (Number(lap.pit_status) === 1) {
          ctx.strokeStyle = "rgba(255,255,255,0.6)"; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
          ctx.beginPath(); ctx.moveTo(xPos, chartArea.top); ctx.lineTo(xPos, chartArea.bottom); ctx.stroke(); ctx.setLineDash([]);
        }
      }
      const styles: Record<string, { color: string; label: string }> = {
        ers: { color: "#ffb020", label: "ERS" }, drs: { color: "#5ad1ff", label: "DRS" },
        engine: { color: "#ff5252", label: "ENG" }, gearbox: { color: "#c084fc", label: "GBX" }, aero: { color: "#9aff9a", label: "AERO" },
      };
      let previous: any = null;
      for (const lap of laps) {
        const damage = lap?.damage;
        if (!damage) continue;
        const faults: string[] = [];
        if (damage.ers_fault) faults.push("ers");
        if (damage.drs_fault) faults.push("drs");
        if (previous) {
          if (Number(damage.engine || 0) - Number(previous.engine || 0) >= 5) faults.push("engine");
          if (Number(damage.gearbox || 0) - Number(previous.gearbox || 0) >= 5) faults.push("gearbox");
          const aero = (d: any) => ["fl_wing", "fr_wing", "rear_wing", "floor", "diffuser", "sidepod"].reduce((sum, key) => sum + Number(d[key] || 0), 0);
          if (aero(damage) - aero(previous) >= 10) faults.push("aero");
        }
        previous = damage;
        faults.forEach((fault, index) => {
          const xPos = pixelForLap(Number(lap.lap)) + index * 2;
          ctx.strokeStyle = styles[fault]!.color; ctx.lineWidth = 2; ctx.setLineDash([2, 4]);
          ctx.beginPath(); ctx.moveTo(xPos, chartArea.top); ctx.lineTo(xPos, chartArea.bottom); ctx.stroke(); ctx.setLineDash([]);
          if (!mobile) { ctx.fillStyle = styles[fault]!.color; ctx.font = "bold 9px sans-serif"; ctx.textAlign = "center"; ctx.fillText(styles[fault]!.label, xPos, chartArea.top + 24 + index * 11); }
        });
      }
      ctx.restore();
    },
  };
}

export function pitLinesPlugin(laps: number[], mobile = false): Plugin {
  return {
    id: "nativePitLines",
    afterDatasetsDraw(chart) {
      if (!laps.length || !chart.chartArea) return;
      const { ctx, chartArea, scales: { x } } = chart;
      const labels = chart.data.labels ?? [];
      ctx.save(); ctx.strokeStyle = "rgba(255,194,51,0.75)"; ctx.fillStyle = "rgba(255,194,51,0.75)"; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.4; ctx.font = "10px 'JetBrains Mono',monospace";
      for (const lap of laps) {
        const index = labels.findIndex((value) => Number(value) === lap);
        const xPos = x.getPixelForValue(index >= 0 ? index : lap);
        if (xPos < chartArea.left || xPos > chartArea.right) continue;
        ctx.beginPath(); ctx.moveTo(xPos, chartArea.top); ctx.lineTo(xPos, chartArea.bottom); ctx.stroke();
        if (!mobile) ctx.fillText(`PIT L${lap}`, xPos + 3, chartArea.top + 11);
      }
      ctx.restore();
    },
  };
}

export function pitLaps(session: any): number[] {
  if (session?.stints?.length > 1) return session.stints.slice(0, -1).map((s: any) => Number(s["end-lap"])).filter((n: number) => n > 0);
  return (session?.lap_history ?? []).filter((lap: any) => Number(lap.pit_status) === 1).map((lap: any) => Number(lap.lap));
}
