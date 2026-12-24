import { useEffect, useRef } from "react";
import {
  Chart,
  registerables,
  type ChartConfiguration,
  type ChartType,
  type Plugin,
} from "chart.js";

Chart.register(...registerables);

const EMPTY_PLUGINS: Plugin[] = [];

const palette: Record<string, string> = {
  "#667eea": "#4ea0ff",
  "rgba(102,126,234,0.1)": "rgba(78,160,255,0.14)",
  "rgba(102,126,234,0.8)": "rgba(78,160,255,0.9)",
  "rgba(102,126,234,.1)": "rgba(78,160,255,0.14)",
  "rgba(102,126,234,.8)": "rgba(78,160,255,0.9)",
  "#ff6b6b": "#ff2d2d",
  "rgba(255,107,107,0.1)": "rgba(255,45,45,0.14)",
  "rgba(255,107,107,0.8)": "rgba(255,45,45,0.9)",
  "rgba(255,107,107,.1)": "rgba(255,45,45,0.14)",
  "rgba(255,107,107,.8)": "rgba(255,45,45,0.9)",
  "#ffd93d": "#ffc847",
  "rgba(255,217,61,.1)": "rgba(255,200,71,0.14)",
  "#51cf66": "#3ddc84",
  "rgba(81,207,102,0.1)": "rgba(61,220,132,0.14)",
  "rgba(81,207,102,0.8)": "rgba(61,220,132,0.9)",
  "#ffd43b": "#ffc847",
  "#a78bfa": "#c084fc",
  "#ff922b": "#ff2d2d",
  "rgba(255,146,43,0.1)": "rgba(255,45,45,0.14)",
};
const remap = (value: unknown) =>
  typeof value === "string"
    ? (palette[value] ?? palette[value.replace(/\s+/g, "")] ?? value)
    : value;

const polish: Plugin = {
  id: "nativeF1Polish",
  beforeInit(chart) {
    const type = "type" in chart.config ? chart.config.type : null;
    const datasets = chart.data.datasets as Array<{
      type?: ChartType;
      borderColor?: unknown;
      backgroundColor?: unknown;
      pointBackgroundColor?: unknown;
      pointBorderColor?: unknown;
      pointHoverBackgroundColor?: unknown;
      pointHoverBorderColor?: unknown;
      tension?: number;
      borderWidth?: number;
      pointRadius?: number;
      pointHoverRadius?: number;
      pointHoverBorderWidth?: number;
      fill?: boolean;
      spanGaps?: boolean;
      borderRadius?: number;
      maxBarThickness?: number;
      borderSkipped?: boolean;
    }>;
    for (const dataset of datasets) {
      dataset.borderColor = remap(dataset.borderColor);
      dataset.backgroundColor = remap(dataset.backgroundColor);
      dataset.pointBackgroundColor = remap(dataset.pointBackgroundColor);
      dataset.pointBorderColor = remap(dataset.pointBorderColor);
      dataset.pointHoverBackgroundColor = remap(dataset.pointHoverBackgroundColor);
      dataset.pointHoverBorderColor = remap(dataset.pointHoverBorderColor);
      if (type === "line" || dataset.type === "line") {
        dataset.tension = 0.18;
        dataset.borderWidth = 1.8;
        dataset.pointRadius = 0;
        dataset.pointHoverRadius ??= 5;
        dataset.pointHoverBorderWidth = 2;
        dataset.pointHoverBackgroundColor ??= "#fff";
        dataset.pointHoverBorderColor ??= dataset.borderColor;
        dataset.fill ??= false;
        dataset.spanGaps ??= true;
      }
      if (type === "bar" || dataset.type === "bar") {
        dataset.borderWidth ??= 0;
        dataset.borderRadius ??= 6;
        dataset.maxBarThickness ??= 28;
        dataset.borderSkipped ??= false;
      }
    }
  },
};
Chart.register(polish);
Chart.defaults.font.family = '"Titillium Web", "Segoe UI", system-ui, sans-serif';
Chart.defaults.font.size = 12;
Chart.defaults.font.weight = "500";
Chart.defaults.color = "#e7e7ec";
Chart.defaults.borderColor = "rgba(255,255,255,0.065)";
Chart.defaults.scale.grid.color = "rgba(255,255,255,0.065)";
Chart.defaults.scale.grid.lineWidth = 1;
Chart.defaults.scale.grid.tickLength = 5;
if ("border" in Chart.defaults.scale) {
  Chart.defaults.scale.border.color = "rgba(255,255,255,0.16)";
}
Chart.defaults.scale.ticks.color = "#858794";
Chart.defaults.scale.ticks.padding = 8;
Chart.defaults.scale.ticks.font = { family: '"JetBrains Mono", monospace', size: 10 };
if (Chart.defaults.animation !== false) {
  Chart.defaults.animation.duration = 420;
  Chart.defaults.animation.easing = "easeOutQuart";
}
Object.assign(Chart.defaults.plugins.legend.labels, {
  color: "#e7e7ec",
  usePointStyle: true,
  pointStyle: "rectRounded",
  boxHeight: 8,
  padding: 14,
  font: { family: '"Titillium Web", sans-serif', size: 12, weight: 600 },
});
Object.assign(Chart.defaults.plugins.tooltip, {
  enabled: true,
  backgroundColor: "rgba(12,12,18,0.96)",
  borderColor: "rgba(255,255,255,0.16)",
  borderWidth: 1,
  titleColor: "#fff",
  titleFont: { family: '"Titillium Web", sans-serif', size: 12, weight: 700 },
  titleMarginBottom: 8,
  bodyColor: "#e8e8ee",
  bodyFont: { family: '"JetBrains Mono", monospace', size: 11 },
  bodySpacing: 4,
  padding: 12,
  cornerRadius: 4,
  boxPadding: 6,
  usePointStyle: true,
  caretSize: 6,
  displayColors: true,
  intersect: false,
  mode: "index",
});

export function ChartCanvas({
  config,
  plugins = EMPTY_PLUGINS,
  className = "",
}: {
  config: ChartConfiguration;
  plugins?: Plugin[];
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const chart = new Chart(context, {
      ...config,
      plugins: [...(config.plugins ?? []), ...plugins],
    });
    return () => chart.destroy();
  }, [config, plugins]);
  return <canvas ref={ref} className={className} role="img" />;
}
