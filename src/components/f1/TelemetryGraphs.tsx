import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Chart, type ChartConfiguration, type ChartDataset, type Plugin } from "chart.js";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { NativeChartCard } from "./NativeChartCard";
import {
  averageBounds,
  pitLinesPlugin,
  secondsToTime,
  telemetryStatusPlugin,
  timeToSeconds,
} from "@/lib/native-chart-utils";
import { decodePngtLap, type PngtArchive, type PngtLap } from "@/lib/pngt-telemetry";
import { lapOvertakesFor } from "@/lib/telemetry-overtakes";

const COLORS = ["#4ea0ff", "#ffc847", "#c084fc"];
const MAX_RIVALS = 3;

function numeric(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function traceAxisTime(value: string | number) {
  return secondsToTime(value).replace(/\.\d{3}$/, "");
}

function comparisonDataset(
  driver: any,
  laps: number[],
  label: string,
  color: string,
  read: (lap: any) => number | null,
) {
  const byLap = new Map(driver.lap_history.map((lap: any) => [Number(lap.lap), lap]));
  return {
    label: `${driver.name} · ${label}`,
    data: laps.map((lap) => read(byLap.get(lap))),
    borderColor: color,
    backgroundColor: `${color}22`,
    tension: 0.4,
    fill: false,
    spanGaps: false,
    borderWidth: 2,
    pointRadius: 1,
  };
}

type TracePoint = { x: number; y: number };
type TraceDataset = ChartDataset<"line", TracePoint[]>;
type TraceHoverValue = { label: string; value: string; color: string };
type TraceHoverReadout = { chartId: string; time: number; values: TraceHoverValue[] };
type TraceWindow = { start: number; end: number };
type TraceHoverHandler = (
  chartId: string,
  readout: Omit<TraceHoverReadout, "chartId"> | null,
) => void;
type TraceNavigation = {
  window: { current: TraceWindow };
  onChange: (window: TraceWindow) => void;
};

function updateTraceWindow(root: Element | null, window: TraceWindow, totalTime: number) {
  root?.querySelectorAll<HTMLCanvasElement>("canvas").forEach((canvas) => {
    const chart = Chart.getChart(canvas);
    const xScale = chart?.scales.x;
    if (!chart || !xScale) return;
    xScale.options.min = totalTime * window.start;
    xScale.options.max = totalTime * window.end;
    chart.update("none");
  });
}

function traceDataset(
  label: string,
  values: number[],
  timeSeconds: number[],
  color: string,
  options: Partial<TraceDataset> = {},
): TraceDataset {
  return {
    label,
    data: values.flatMap((value, index) => {
      const time = timeSeconds[index];
      return typeof time === "number" && Number.isFinite(value) && Number.isFinite(time)
        ? [{ x: time, y: value }]
        : [];
    }),
    borderColor: color,
    backgroundColor: color,
    borderWidth: 1.8,
    pointRadius: 0,
    pointHoverRadius: 0,
    pointHitRadius: 0,
    tension: 0,
    fill: false,
    spanGaps: false,
    ...options,
  };
}

function traceChartConfig(
  datasets: TraceDataset[],
  maxTime: number,
  yScale: Record<string, unknown>,
  extraScales: Record<string, unknown> = {},
  readout?: {
    chartId: string;
    onHover: TraceHoverHandler;
    formatValue: (value: number) => string;
    navigation: TraceNavigation;
  },
): ChartConfiguration<"line", TracePoint[]> {
  let cursorX: number | null = null;
  let removeNavigationListeners: (() => void) | null = null;
  const cursorPlugin: Plugin<"line"> = {
    afterInit(chart) {
      if (!readout) return;
      const { canvas } = chart;
      const { navigation } = readout;
      const initialCursor = canvas.style.cursor;
      const initialTouchAction = canvas.style.touchAction;
      const totalTime = maxTime;
      let pendingWindow: TraceWindow | null = null;
      let navigationFrame: number | null = null;
      let drag: {
        pointerId: number;
        startX: number;
        plotWidth: number;
        initialWindow: TraceWindow;
        moved: boolean;
      } | null = null;

      const flushWindow = () => {
        navigationFrame = null;
        const window = pendingWindow;
        pendingWindow = null;
        if (window) navigation.onChange(window);
      };
      const queueWindow = (window: TraceWindow) => {
        navigation.window.current = window;
        pendingWindow = window;
        if (navigationFrame === null) navigationFrame = requestAnimationFrame(flushWindow);
      };
      const getPointerRatio = (clientX: number) => {
        const chartArea = chart.chartArea;
        if (!chartArea) return -1;
        const rect = canvas.getBoundingClientRect();
        const pixelX = ((clientX - rect.left) * chart.width) / rect.width;
        return (pixelX - chartArea.left) / chartArea.width;
      };
      const wheel = (event: WheelEvent) => {
        const chartArea = chart.chartArea;
        if (!chartArea) return;
        const rect = canvas.getBoundingClientRect();
        const pixelX = ((event.clientX - rect.left) * chart.width) / rect.width;
        const pixelY = ((event.clientY - rect.top) * chart.height) / rect.height;
        if (
          pixelX < chartArea.left ||
          pixelX > chartArea.right ||
          pixelY < chartArea.top ||
          pixelY > chartArea.bottom ||
          event.deltaY === 0
        ) {
          return;
        }
        event.preventDefault();
        const current = navigation.window.current;
        const size = current.end - current.start;
        const nextSize = Math.max(0.08, Math.min(1, size * Math.exp(event.deltaY * 0.001)));
        const ratio = (pixelX - chartArea.left) / chartArea.width;
        const anchor = current.start + size * ratio;
        const nextStart = Math.max(0, Math.min(1 - nextSize, anchor - nextSize * ratio));
        const next = { start: nextStart, end: nextStart + nextSize };
        queueWindow(next);
      };
      const pointerDown = (event: PointerEvent) => {
        if (event.button !== 0 || drag) return;
        const chartArea = chart.chartArea;
        if (!chartArea) return;
        const ratio = getPointerRatio(event.clientX);
        if (ratio < 0 || ratio > 1) return;
        const rect = canvas.getBoundingClientRect();
        const pixelY = ((event.clientY - rect.top) * chart.height) / rect.height;
        if (pixelY < chartArea.top || pixelY > chartArea.bottom) return;
        drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          plotWidth: (chartArea.width * rect.width) / chart.width,
          initialWindow: navigation.window.current,
          moved: false,
        };
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor = "grabbing";
        event.preventDefault();
      };
      const pointerMove = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const delta = (drag.startX - event.clientX) / drag.plotWidth;
        const size = drag.initialWindow.end - drag.initialWindow.start;
        const nextStart = Math.max(0, Math.min(1 - size, drag.initialWindow.start + delta * size));
        const next = { start: nextStart, end: nextStart + size };
        drag.moved ||= nextStart !== navigation.window.current.start;
        queueWindow(next);
      };
      const pointerUp = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const moved = drag.moved;
        drag = null;
        if (canvas.hasPointerCapture(event.pointerId))
          canvas.releasePointerCapture(event.pointerId);
        canvas.style.cursor = initialCursor;
        if (moved) {
          if (navigationFrame !== null) cancelAnimationFrame(navigationFrame);
          flushWindow();
        }
      };

      canvas.addEventListener("wheel", wheel, { passive: false });
      canvas.addEventListener("pointerdown", pointerDown);
      canvas.addEventListener("pointermove", pointerMove);
      canvas.addEventListener("pointerup", pointerUp);
      canvas.addEventListener("pointercancel", pointerUp);
      canvas.style.touchAction = "none";
      canvas.style.cursor = "grab";
      removeNavigationListeners = () => {
        if (navigationFrame !== null) cancelAnimationFrame(navigationFrame);
        canvas.removeEventListener("wheel", wheel);
        canvas.removeEventListener("pointerdown", pointerDown);
        canvas.removeEventListener("pointermove", pointerMove);
        canvas.removeEventListener("pointerup", pointerUp);
        canvas.removeEventListener("pointercancel", pointerUp);
        canvas.style.touchAction = initialTouchAction;
        canvas.style.cursor = initialCursor;
      };
    },
    id: "telemetryTraceCursor",
    afterEvent(chart, args) {
      const { chartArea } = chart;
      const x = args.event.x;
      const y = args.event.y;
      const nextX =
        args.event.type !== "mouseout" &&
        chartArea &&
        x !== null &&
        y !== null &&
        x >= chartArea.left &&
        x <= chartArea.right &&
        y >= chartArea.top &&
        y <= chartArea.bottom
          ? x
          : null;
      if (nextX !== cursorX) {
        cursorX = nextX;
        args.changed = true;
      }
    },
    afterDatasetsDraw(chart) {
      if (cursorX === null || !chart.chartArea) return;
      const { ctx, chartArea } = chart;
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,.55)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cursorX, chartArea.top);
      ctx.lineTo(cursorX, chartArea.bottom);
      ctx.stroke();
      ctx.restore();
    },
    afterDestroy() {
      removeNavigationListeners?.();
      removeNavigationListeners = null;
    },
  };
  return {
    type: "line",
    data: { datasets },
    plugins: [cursorPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "nearest", intersect: false, axis: "x" },
      parsing: false,
      plugins: {
        legend: { display: true, position: "top", labels: { boxWidth: 12, padding: 10 } },
        tooltip: { enabled: false },
      },
      ...(readout
        ? {
            onHover: (event, _activeElements, chart) => {
              const { chartArea } = chart;
              const pixelX = event.x;
              const pixelY = event.y;
              if (
                !chartArea ||
                pixelX === null ||
                pixelY === null ||
                pixelX < chartArea.left ||
                pixelX > chartArea.right ||
                pixelY < chartArea.top ||
                pixelY > chartArea.bottom
              ) {
                readout.onHover(readout.chartId, null);
                return;
              }

              const time = chart.scales.x!.getValueForPixel(pixelX);
              if (typeof time !== "number" || !Number.isFinite(time)) {
                readout.onHover(readout.chartId, null);
                return;
              }
              const values = datasets.flatMap((dataset) => {
                const points = dataset.data;
                if (!points.length) return [];
                let low = 0;
                let high = points.length - 1;
                while (low < high) {
                  const middle = Math.floor((low + high) / 2);
                  if (points[middle]!.x < time) low = middle + 1;
                  else high = middle;
                }
                const point =
                  low > 0 && Math.abs(points[low - 1]!.x - time) < Math.abs(points[low]!.x - time)
                    ? points[low - 1]!
                    : points[low]!;
                const color = dataset.borderColor;
                return [
                  {
                    label: dataset.label ?? "Signal",
                    value: readout.formatValue(point.y),
                    color: typeof color === "string" ? color : "#e7e7ec",
                  },
                ];
              });
              readout.onHover(readout.chartId, { time, values });
            },
          }
        : {}),
      scales: {
        x: {
          type: "linear",
          min: 0,
          max: maxTime,
          title: { display: true, text: "Lap time (m:ss)" },
          ticks: { maxTicksLimit: 9, callback: (value) => traceAxisTime(value) },
          grid: { display: false },
        },
        y: {
          type: "linear",
          position: "left",
          grid: { color: "rgba(255,255,255,.08)" },
          ...yScale,
        },
        ...extraScales,
      },
    },
  };
}

export function DetailedTelemetryTraces({
  archive,
  loading,
  error,
  season,
  track,
  cat,
  sessionId,
  sessionLabel,
  sessionCategory,
  raceStory = null,
  comparisonArchive = null,
  comparisonSessionId = null,
  comparisonSessionLabel = null,
  comparisonLoading = false,
}: {
  archive: PngtArchive | null;
  loading: boolean;
  error: string | null;
  season: number;
  track: string;
  cat?: string;
  sessionId: string;
  sessionLabel?: string;
  sessionCategory: string;
  raceStory?: unknown;
  comparisonArchive?: PngtArchive | null;
  comparisonSessionId?: string | null;
  comparisonSessionLabel?: string | null;
  comparisonLoading?: boolean;
}) {
  const [driverIndex, setDriverIndex] = useState<number | null>(null);
  const [lapNumber, setLapNumber] = useState<number | null>(null);
  const [comparisonLapNumber, setComparisonLapNumber] = useState<number | null>(null);
  const [visibleWindow, setVisibleWindow] = useState({ start: 0, end: 1 });
  const visibleWindowRef = useRef(visibleWindow);
  const tracesElementRef = useRef<HTMLDivElement>(null);
  visibleWindowRef.current = visibleWindow;
  const [hoverReadout, setHoverReadout] = useState<TraceHoverReadout | null>(null);
  const traceNavigation = useMemo<TraceNavigation>(
    () => ({
      window: visibleWindowRef,
      onChange: setVisibleWindow,
    }),
    [],
  );

  const reportTraceHover = useCallback<TraceHoverHandler>((chartId, readout) => {
    setHoverReadout((current) =>
      readout ? { chartId, ...readout } : current?.chartId === chartId ? null : current,
    );
  }, []);

  useEffect(() => {
    setDriverIndex(null);
    setLapNumber(null);
    setComparisonLapNumber(null);
    setVisibleWindow({ start: 0, end: 1 });
    setHoverReadout(null);
  }, [sessionId, archive?.sessionUid]);

  useEffect(() => {
    setComparisonLapNumber(null);
    setVisibleWindow({ start: 0, end: 1 });
  }, [comparisonSessionId, comparisonArchive?.sessionUid]);

  useEffect(() => {
    setHoverReadout(null);
  }, [driverIndex, lapNumber, comparisonLapNumber, visibleWindow.start, visibleWindow.end]);

  const selectableDrivers =
    archive?.drivers.filter((entry) => entry.driver_index === archive.playerIndex) ?? [];
  const driver =
    selectableDrivers.find((entry) => entry.driver_index === driverIndex) ??
    selectableDrivers.find((entry) => entry.driver_index === archive?.playerIndex) ??
    selectableDrivers[0] ??
    null;
  const driverLaps = useMemo(
    () => [...(driver?.laps ?? [])].sort((a, b) => a.lap_number - b.lap_number),
    [driver],
  );
  const comparisonDriver = comparisonSessionId
    ? (comparisonArchive?.drivers.find(
        (entry) => entry.driver_index === comparisonArchive?.playerIndex,
      ) ?? null)
    : driver;
  const comparisonDriverLaps = useMemo(
    () => [...(comparisonDriver?.laps ?? [])].sort((a, b) => a.lap_number - b.lap_number),
    [comparisonDriver],
  );
  const lap =
    driverLaps.find((entry) => entry.lap_number === lapNumber) ??
    driverLaps.find((entry) => entry.is_good) ??
    driverLaps[0] ??
    null;
  const lapIndex = lap ? driverLaps.findIndex((entry) => entry.lap_number === lap.lap_number) : -1;
  const comparisonLap = comparisonSessionId
    ? (comparisonDriverLaps.find((entry) => entry.lap_number === comparisonLapNumber) ??
      comparisonDriverLaps.find((entry) => entry.is_good) ??
      comparisonDriverLaps[0] ??
      null)
    : (driverLaps.find((entry) => entry.lap_number === comparisonLapNumber) ?? null);

  const decoded = useMemo(() => {
    if (!archive || !driver || !lap) return { telemetry: null, error: null };
    try {
      return {
        telemetry: decodePngtLap(archive, driver.driver_index, lap.lap_number),
        error: null,
      };
    } catch (decodeError) {
      return {
        telemetry: null,
        error: decodeError instanceof Error ? decodeError.message : String(decodeError),
      };
    }
  }, [archive, driver, lap]);
  const decodedComparison = useMemo(() => {
    const sourceArchive = comparisonSessionId ? comparisonArchive : archive;
    if (!sourceArchive || !comparisonDriver || !comparisonLap) {
      return { telemetry: null, error: null };
    }
    try {
      return {
        telemetry: decodePngtLap(
          sourceArchive,
          comparisonDriver.driver_index,
          comparisonLap.lap_number,
        ),
        error: null,
      };
    } catch (decodeError) {
      return {
        telemetry: null,
        error: decodeError instanceof Error ? decodeError.message : String(decodeError),
      };
    }
  }, [archive, comparisonArchive, comparisonSessionId, comparisonDriver, comparisonLap]);

  const telemetry = decoded.telemetry;
  const comparisonTelemetry = decodedComparison.telemetry;
  const maxTime = Math.max(
    telemetry?.timeSeconds.at(-1) ?? 0,
    comparisonTelemetry?.timeSeconds.at(-1) ?? 0,
  );
  const minTime = maxTime * visibleWindow.start;
  const chartMaxTime = maxTime * visibleWindow.end;
  useLayoutEffect(() => {
    updateTraceWindow(tracesElementRef.current, visibleWindow, maxTime);
  }, [visibleWindow, maxTime]);
  const sessionTypeLabel = sessionLabel?.split(" · ", 1)[0] ?? "";
  const canShowOvertakes =
    /race|sprint/i.test(`${sessionCategory} ${sessionTypeLabel}`) &&
    !/qual|shootout|practice|time.?trial|^(q[123]|fp[123])$/i.test(sessionTypeLabel);
  const lapOvertakes = lap
    ? lapOvertakesFor(raceStory, lap.lap_number)
    : { made: [], suffered: [] };
  const canUseLapForErs =
    /^(race|sprint)$/i.test(sessionCategory) &&
    !/qual|shootout|practice|time.?trial|^(q[123]|fp[123])$/i.test(sessionTypeLabel);
  const comparisonArchiveUnavailable = Boolean(
    comparisonSessionId && !comparisonLoading && !comparisonArchive,
  );
  const comparisonArchiveHasNoLaps = Boolean(
    comparisonSessionId && !comparisonLoading && comparisonArchive && !comparisonDriverLaps.length,
  );
  const selectLap = (nextLap: PngtLap | undefined) => {
    if (!nextLap) return;
    setLapNumber(nextLap.lap_number);
    if (!comparisonSessionId) {
      setComparisonLapNumber((selected) => (selected === nextLap.lap_number ? null : selected));
    }
    setVisibleWindow({ start: 0, end: 1 });
  };
  const pedalConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset("Throttle", telemetry.throttle, telemetry.timeSeconds, "#20bd63"),
              traceDataset("Brake", telemetry.brake, telemetry.timeSeconds, "#f04444"),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      "Throttle (comparison)",
                      comparisonTelemetry.throttle,
                      comparisonTelemetry.timeSeconds,
                      "#62e89a",
                      { borderDash: [6, 4] },
                    ),
                    traceDataset(
                      "Brake (comparison)",
                      comparisonTelemetry.brake,
                      comparisonTelemetry.timeSeconds,
                      "#ff8585",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            maxTime,
            { min: 0, max: 100, title: { display: true, text: "Input (%)" } },
            {},
            {
              chartId: "lapInputs",
              onHover: reportTraceHover,
              formatValue: (value) => `${value.toFixed(0)}%`,
              navigation: traceNavigation,
            },
          )
        : undefined,
    [telemetry, comparisonTelemetry, maxTime, reportTraceHover, traceNavigation],
  );
  const speedConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset("Speed", telemetry.speed, telemetry.timeSeconds, "#18a9e0"),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      "Speed (comparison)",
                      comparisonTelemetry.speed,
                      comparisonTelemetry.timeSeconds,
                      "#80ceef",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            maxTime,
            { min: 0, title: { display: true, text: "km/h" } },
            {},
            {
              chartId: "lapSpeed",
              onHover: reportTraceHover,
              formatValue: (value) => `${value.toFixed(0)} km/h`,
              navigation: traceNavigation,
            },
          )
        : undefined,
    [telemetry, comparisonTelemetry, maxTime, reportTraceHover, traceNavigation],
  );
  const ersModeConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset("ERS mode", telemetry.ersMode, telemetry.timeSeconds, "#f1c40f", {
                stepped: "after",
              }),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      "ERS mode (comparison)",
                      comparisonTelemetry.ersMode,
                      comparisonTelemetry.timeSeconds,
                      "#ffe27a",
                      { stepped: "after", borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            maxTime,
            {
              min: 0,
              max: 3,
              ticks: { stepSize: 1, callback: (value: string | number) => `Mode ${value}` },
              title: { display: true, text: "ERS mode" },
            },
            {},
            {
              chartId: "lapErsMode",
              onHover: reportTraceHover,
              formatValue: (value) => `Mode ${Math.round(value)}`,
              navigation: traceNavigation,
            },
          )
        : undefined,
    [telemetry, comparisonTelemetry, maxTime, reportTraceHover, traceNavigation],
  );
  const energyStoredConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(
                "Energy stored",
                telemetry.ersStorePercent,
                telemetry.timeSeconds,
                "#ff8c42",
              ),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      "Energy stored (comparison)",
                      comparisonTelemetry.ersStorePercent,
                      comparisonTelemetry.timeSeconds,
                      "#ffc08e",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            maxTime,
            { min: 0, max: 100, title: { display: true, text: "Energy stored (%)" } },
            {},
            {
              chartId: "lapEnergyStored",
              onHover: reportTraceHover,
              formatValue: (value) => `${value.toFixed(1)}%`,
              navigation: traceNavigation,
            },
          )
        : undefined,
    [telemetry, comparisonTelemetry, maxTime, reportTraceHover, traceNavigation],
  );
  const gearConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset("Gear", telemetry.gear, telemetry.timeSeconds, "#a0a0a0", {
                stepped: "after",
              }),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      "Gear (comparison)",
                      comparisonTelemetry.gear,
                      comparisonTelemetry.timeSeconds,
                      "#d2d2d2",
                      { stepped: "after", borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            maxTime,
            {
              min: 0,
              max: 8,
              ticks: { stepSize: 1 },
              title: { display: true, text: "Gear" },
            },
            {},
            {
              chartId: "lapGear",
              onHover: reportTraceHover,
              formatValue: (value) => `${Math.round(value)}`,
              navigation: traceNavigation,
            },
          )
        : undefined,
    [telemetry, comparisonTelemetry, maxTime, reportTraceHover, traceNavigation],
  );
  const steeringConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset("Steering", telemetry.steering, telemetry.timeSeconds, "#a78bfa"),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      "Steering (comparison)",
                      comparisonTelemetry.steering,
                      comparisonTelemetry.timeSeconds,
                      "#d4c3ff",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            maxTime,
            { min: -100, max: 100, title: { display: true, text: "Steering (%)" } },
            {},
            {
              chartId: "lapSteering",
              onHover: reportTraceHover,
              formatValue: (value) => `${value.toFixed(0)}%`,
              navigation: traceNavigation,
            },
          )
        : undefined,
    [telemetry, comparisonTelemetry, maxTime, reportTraceHover, traceNavigation],
  );

  const renderReadout = (chartId: string) => {
    const readout = hoverReadout?.chartId === chartId ? hoverReadout : null;
    return (
      <div className="nt-trace-readout" aria-live="polite">
        <strong>
          {readout ? `At ${secondsToTime(readout.time)}` : "Hover over the graph to inspect values"}
        </strong>
        {readout?.values.map((entry, index) => (
          <span className="nt-trace-readout-value" key={`${entry.label}-${index}`}>
            <i
              className="nt-trace-readout-swatch"
              style={{ backgroundColor: entry.color }}
              aria-hidden="true"
            />
            {entry.label}: {entry.value}
          </span>
        ))}
      </div>
    );
  };

  return (
    <section className="nt-trace-section" aria-label="Lap telemetry">
      <div className="nt-trace-heading">
        <div>
          <h2>Lap telemetry</h2>
          <p>Signals are aligned by elapsed time.</p>
          {archive && driver && lap && canUseLapForErs && (
            <div className="mt-2">
              {lap.valid ? (
                <Link
                  to="/season/$season/track/$track/$view"
                  params={{
                    season: String(season),
                    track,
                    view: "ers-map",
                  }}
                  search={{
                    cat: cat || "Race",
                    ersSourceSessionId: sessionId,
                    ersSourceDriverIndex: driver.driver_index,
                    ersSourceLapNumber: lap.lap_number,
                  }}
                  className="nt-button nt-lap-nav-button"
                  aria-label={`Use ${driver.name} lap ${lap.lap_number} for the race ERS map`}
                >
                  Use Lap {lap.lap_number} for Race ERS map
                </Link>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Select a valid lap to use it for the Race ERS map.
                </p>
              )}
            </div>
          )}
        </div>
        {archive && driver && lap && (
          <div className="nt-trace-controls">
            <label className="nt-field">
              Driver
              <select
                value={driver.driver_index}
                onChange={(event) => {
                  setDriverIndex(Number(event.currentTarget.value));
                  setLapNumber(null);
                  setComparisonLapNumber(null);
                  setVisibleWindow({ start: 0, end: 1 });
                }}
              >
                {selectableDrivers.map((entry) => (
                  <option key={entry.driver_index} value={entry.driver_index}>
                    {entry.name}
                    {entry.team ? ` · ${entry.team}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="nt-lap-navigation" aria-label="Saved lap navigation">
              <button
                type="button"
                className="nt-button nt-lap-nav-button"
                aria-label="Previous saved lap"
                disabled={lapIndex <= 0}
                onClick={() => selectLap(driverLaps[lapIndex - 1])}
              >
                <ChevronLeft size={16} aria-hidden="true" />
                Previous
              </button>
              <label className="nt-lap-slider">
                <span>
                  Lap {lap.lap_number} of {driverLaps.length} ·{" "}
                  {secondsToTime(lap.lap_time_ms / 1000)}
                  {lap.is_good ? " · best" : ""}
                </span>
                <input
                  type="range"
                  aria-label="Select saved lap"
                  min={0}
                  max={Math.max(0, driverLaps.length - 1)}
                  step={1}
                  value={lapIndex}
                  onChange={(event) => selectLap(driverLaps[Number(event.currentTarget.value)])}
                />
              </label>
              <button
                type="button"
                className="nt-button nt-lap-nav-button"
                aria-label="Next saved lap"
                disabled={lapIndex < 0 || lapIndex >= driverLaps.length - 1}
                onClick={() => selectLap(driverLaps[lapIndex + 1])}
              >
                Next
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
            <label className="nt-field">
              {comparisonSessionId
                ? `Compare with ${comparisonSessionLabel || "selected session"} lap`
                : "Compare with lap"}
              <select
                value={comparisonLap?.lap_number ?? ""}
                disabled={comparisonLoading || Boolean(comparisonSessionId && !comparisonArchive)}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setComparisonLapNumber(value ? Number(value) : null);
                  setVisibleWindow({ start: 0, end: 1 });
                }}
              >
                {comparisonSessionId ? (
                  comparisonDriverLaps.length ? (
                    comparisonDriverLaps.map((entry) => (
                      <option key={entry.lap_number} value={entry.lap_number}>
                        Lap {entry.lap_number} · {secondsToTime(entry.lap_time_ms / 1000)}
                        {entry.is_good ? " · best" : ""}
                      </option>
                    ))
                  ) : (
                    <option value="">
                      {comparisonLoading ? "Loading laps…" : "No detailed laps available"}
                    </option>
                  )
                ) : (
                  <>
                    <option value="">Off</option>
                    {driverLaps
                      .filter((entry) => entry.lap_number !== lap.lap_number)
                      .map((entry) => (
                        <option key={entry.lap_number} value={entry.lap_number}>
                          Lap {entry.lap_number} · {secondsToTime(entry.lap_time_ms / 1000)}
                          {entry.is_good ? " · best" : ""}
                        </option>
                      ))}
                  </>
                )}
              </select>
            </label>
            {comparisonArchiveUnavailable && (
              <p className="self-end text-xs text-muted-foreground" role="status">
                No detailed telemetry archive is saved for the comparison session.
              </p>
            )}
            {comparisonArchiveHasNoLaps && (
              <p className="self-end text-xs text-muted-foreground" role="status">
                No detailed laps are available in the comparison archive.
              </p>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="nt-empty">Loading detailed lap telemetry…</div>
      ) : error ? (
        <div className="nt-error" role="alert">
          Could not load the detailed telemetry archive: {error}
        </div>
      ) : !archive ? (
        <div className="nt-empty">
          No detailed channel archive is saved for this session. Add its PNGT archive and matching
          JSON summary through Upload to add these lap traces.
        </div>
      ) : decoded.error ? (
        <div className="nt-error" role="alert">
          Could not decode this lap: {decoded.error}
        </div>
      ) : telemetry &&
        maxTime > 0 &&
        pedalConfig &&
        speedConfig &&
        ersModeConfig &&
        energyStoredConfig &&
        gearConfig &&
        steeringConfig ? (
        <div className="nt-traces" ref={tracesElementRef}>
          {decodedComparison.error && (
            <div className="nt-error" role="alert">
              Could not decode comparison lap: {decodedComparison.error}
            </div>
          )}
          {canShowOvertakes &&
            (lapOvertakes.made.length > 0 || lapOvertakes.suffered.length > 0) && (
              <div className="nt-overtake-note" role="note">
                <strong>Lap {lap?.lap_number}</strong>
                {lapOvertakes.made.length > 0 && (
                  <span>
                    Passed: {lapOvertakes.made.map(({ opponent }) => opponent).join(", ")}
                  </span>
                )}
                {lapOvertakes.suffered.length > 0 && (
                  <span>
                    Passed by: {lapOvertakes.suffered.map(({ opponent }) => opponent).join(", ")}
                  </span>
                )}
                <span>
                  Repeated records for the same rival on this lap are grouped; exact timing is
                  unavailable.
                </span>
              </div>
            )}
          <div className="nt-trace-zoom" aria-label="Graph navigation">
            <span className="nt-trace-zoom-range">
              {secondsToTime(minTime)}–{secondsToTime(chartMaxTime)}
            </span>
            <span className="nt-trace-zoom-hint">Scroll to zoom · drag to pan</span>
            <button
              type="button"
              className="nt-button"
              aria-label="Reset graph zoom"
              disabled={visibleWindow.start === 0 && visibleWindow.end === 1}
              onClick={() => {
                const resetWindow = { start: 0, end: 1 };
                visibleWindowRef.current = resetWindow;
                setVisibleWindow(resetWindow);
              }}
            >
              Reset
            </button>
          </div>
          <NativeChartCard
            id="lapInputs"
            title="Throttle & brake"
            config={pedalConfig}
            chartFooter={renderReadout("lapInputs")}
          />
          <NativeChartCard
            id="lapSpeed"
            title="Speed"
            config={speedConfig}
            chartFooter={renderReadout("lapSpeed")}
          />
          <NativeChartCard
            id="lapErsMode"
            title="ERS mode"
            config={ersModeConfig}
            chartFooter={renderReadout("lapErsMode")}
          />
          <NativeChartCard
            id="lapEnergyStored"
            title="Energy stored"
            config={energyStoredConfig}
            chartFooter={renderReadout("lapEnergyStored")}
          />
          <NativeChartCard
            id="lapGear"
            title="Gear"
            config={gearConfig}
            chartFooter={renderReadout("lapGear")}
          />
          <NativeChartCard
            id="lapSteering"
            title="Steering"
            config={steeringConfig}
            chartFooter={renderReadout("lapSteering")}
          />
        </div>
      ) : (
        <div className="nt-empty">No usable lap samples are available in this archive.</div>
      )}
    </section>
  );
}

export function TelemetryGraphs({ session }: { session: any }) {
  const laps: any[] = session.lap_history ?? [];
  const labels = laps.map((lap) => Number(lap.lap));
  const rivals = (session.other_driver_lap_histories ?? []).filter(
    (driver: any) => driver?.lap_history?.length,
  );
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    setSelected([]);
  }, [session.id]);
  const drivers = selected
    .map((name) => rivals.find((driver: any) => driver.name === name))
    .filter(Boolean);
  const mobile = typeof window !== "undefined" && window.innerWidth <= 640;
  const statusPlugin = useMemo(() => telemetryStatusPlugin(laps, mobile), [laps, mobile]);
  const pits = useMemo(
    () =>
      pitLinesPlugin(
        laps.filter((lap) => Number(lap.pit_status) === 1).map((lap) => Number(lap.lap)),
        mobile,
      ),
    [laps, mobile],
  );
  const plugins = useMemo(() => [statusPlugin], [statusPlugin]);
  const fastestTimes = laps.map((lap) =>
    Number(lap.sc_status) === 3 ? null : timeToSeconds(lap.lap_time),
  );
  const validFastest = fastestTimes.filter((v): v is number => v != null);
  const fastest = validFastest.length ? Math.min(...validFastest) : null;
  const fastestLap = fastest == null ? null : labels[fastestTimes.indexOf(fastest)];

  const fastestPlugin = useMemo(
    (): Plugin[] =>
      fastest && fastestLap
        ? [
            {
              id: "fastestLapLine",
              afterDatasetsDraw(chart) {
                if (!chart.chartArea) return;
                const index = labels.indexOf(fastestLap);
                const x = chart.scales.x!.getPixelForValue(index);
                const { ctx, chartArea } = chart;
                ctx.save();
                ctx.strokeStyle = "rgba(170,88,255,.95)";
                ctx.fillStyle = "rgba(170,88,255,.95)";
                ctx.lineWidth = 2;
                ctx.setLineDash([6, 4]);
                ctx.beginPath();
                ctx.moveTo(x, chartArea.top);
                ctx.lineTo(x, chartArea.bottom);
                ctx.stroke();
                ctx.setLineDash([]);
                if (!mobile) {
                  ctx.font = "11px sans-serif";
                  ctx.textAlign = x > chartArea.right - 180 ? "right" : "left";
                  ctx.fillText(
                    `Fastest lap ${fastestLap}: ${secondsToTime(fastest)}`,
                    x + (x > chartArea.right - 180 ? -5 : 5),
                    chartArea.top + 15,
                  );
                }
                ctx.restore();
              },
            },
          ]
        : [],
    [fastest, fastestLap, mobile],
  );

  const baseOptions = (time = false, y: Record<string, unknown> = {}) => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index" as const, intersect: false, axis: "x" as const },
    layout: { padding: mobile ? 5 : 10 },
    plugins: {
      legend: {
        position: mobile ? ("bottom" as const) : ("top" as const),
        labels: { boxWidth: mobile ? 12 : 15, padding: mobile ? 8 : 15 },
      },
      tooltip: time
        ? {
            mode: "index" as const,
            intersect: false,
            callbacks: {
              label: (context: any) =>
                `${context.dataset.label}: ${secondsToTime(context.parsed.y)}`,
            },
          }
        : { mode: "index" as const, intersect: false },
    },
    scales: {
      x: {
        ticks: {
          font: { size: mobile ? 9 : 11 },
          maxRotation: mobile ? 45 : 0,
          autoSkip: true,
          maxTicksLimit: mobile ? 8 : 12,
        },
        grid: { display: !mobile },
      },
      y: {
        beginAtZero: !time,
        ticks: {
          font: { size: mobile ? 9 : 11 },
          maxTicksLimit: mobile ? 5 : 8,
          ...(time ? { callback: (value: unknown) => secondsToTime(value) } : {}),
        },
        grid: { color: "rgba(255,255,255,.065)" },
        ...y,
      },
    },
  });
  const config = (
    type: "line" | "bar",
    datasets: any[],
    time = false,
    y: Record<string, unknown> = {},
  ): ChartConfiguration => ({
    type,
    data: { labels, datasets },
    options: baseOptions(time, y) as any,
  });

  const lapValues = laps.map((lap) => timeToSeconds(lap.lap_time));
  const comparisonLapValues = drivers.flatMap((driver: any) =>
    driver.lap_history.map((lap: any) => timeToSeconds(lap.lap_time)),
  );
  const lapChart = useMemo(
    () =>
      config(
        "line",
        [
          {
            label: "Lap Time",
            data: lapValues,
            borderColor: "#667eea",
            backgroundColor: "rgba(102,126,234,.1)",
            tension: 0.4,
            fill: true,
            spanGaps: false,
          },
          ...drivers.map((driver: any, index: number) =>
            comparisonDataset(driver, labels, "lap time", COLORS[index]!, (lap) =>
              timeToSeconds(lap?.lap_time),
            ),
          ),
        ],
        true,
        {
          ...averageBounds([...lapValues, ...comparisonLapValues], 0.25, 0.5),
          ticks: {
            maxTicksLimit: 6,
            stepSize: 0.1,
            callback: (value: unknown) => secondsToTime(value),
          },
        },
      ),
    [session.id, selected],
  );

  const pace = session.race_story?.pace_delta ?? [];
  const paceChart = useMemo(
    (): ChartConfiguration => ({
      type: "bar",
      data: {
        labels: pace.map((p: any) => p.lap),
        datasets: [
          {
            label: "Δ vs field median (s)",
            data: pace.map((p: any) => Number(p.delta_ms) / 1000),
            backgroundColor: pace.map((p: any) =>
              Number(p.delta_ms) < 0 ? "rgba(61,220,132,.85)" : "rgba(255,45,45,.85)",
            ),
            borderWidth: 0,
          },
        ],
      },
      options: {
        ...baseOptions(),
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (c: any) => `${c.parsed.y > 0 ? "+" : ""}${c.parsed.y.toFixed(3)} s vs median`,
            },
          },
        },
        scales: {
          x: { title: { display: true, text: "Lap" } },
          y: {
            title: { display: true, text: "Δ seconds (− = faster)" },
            grid: {
              color: (ctx: any) =>
                ctx.tick.value === 0 ? "rgba(255,255,255,.5)" : "rgba(255,255,255,.16)",
            },
          },
        },
      } as any,
    }),
    [session.id],
  );

  const fuelValues = [
    ...laps.map((lap) => numeric(lap.fuel_kg)),
    ...drivers.flatMap((driver: any) => driver.lap_history.map((lap: any) => numeric(lap.fuel_kg))),
  ];
  const fuelChart = useMemo(
    () =>
      config(
        "line",
        [
          {
            label: "Fuel Level",
            data: laps.map((lap) => numeric(lap.fuel_kg)),
            borderColor: "#ff6b6b",
            backgroundColor: "rgba(255,107,107,.1)",
            tension: 0.4,
            fill: true,
          },
          ...drivers.map((driver: any, index: number) =>
            comparisonDataset(driver, labels, "fuel", COLORS[index]!, (lap) =>
              numeric(lap?.fuel_kg),
            ),
          ),
        ],
        false,
        { ...averageBounds(fuelValues, 0.5, 2), ticks: { maxTicksLimit: 6, stepSize: 0.5 } },
      ),
    [session.id, selected],
  );

  const consumption = laps.map((lap, index) => {
    const current = numeric(lap.fuel_kg) ?? 0;
    const previous =
      index === 0
        ? Number(session.starting_fuel || current)
        : (numeric(laps[index - 1]?.fuel_kg) ?? current);
    return Number(Math.max(0, previous - current).toFixed(2));
  });
  const consumptionSets = drivers.map((driver: any, index: number) => {
    let previous = Number(driver.starting_fuel || driver.lap_history[0]?.fuel_kg || 0);
    const byLap = new Map<number, number>();
    for (const lap of driver.lap_history) {
      const fuel = Number(lap.fuel_kg);
      if (Number.isFinite(fuel)) {
        byLap.set(Number(lap.lap), Number(Math.max(0, previous - fuel).toFixed(2)));
        previous = fuel;
      }
    }
    return {
      label: `${driver.name} · Fuel consumed`,
      data: labels.map((lap) => byLap.get(lap) ?? null),
      borderColor: COLORS[index]!,
      backgroundColor: `${COLORS[index]}22`,
      tension: 0.4,
      fill: false,
      spanGaps: false,
      borderWidth: 2,
    };
  });
  const consumptionChart = useMemo(
    () =>
      config(
        "line",
        [
          {
            label: "Fuel Consumed (kg)",
            data: consumption,
            borderColor: "#ffd93d",
            backgroundColor: "rgba(255,217,61,.1)",
            tension: 0.4,
            fill: true,
          },
          ...consumptionSets,
        ],
        false,
        {
          ...averageBounds(
            [...consumption, ...consumptionSets.flatMap((set) => set.data)],
            0.25,
            0.5,
          ),
          ticks: { maxTicksLimit: 5, stepSize: 0.25 },
        },
      ),
    [session.id, selected],
  );

  const wearColor = (value: unknown, base: string) =>
    Number(value) >= 80 ? "#ff4545" : Number(value) >= 60 ? "#ff9f43" : base;
  const wearDataset = (label: string, key: string | null, color: string, dashed = false) => ({
    label,
    data: laps.map((lap) =>
      key
        ? numeric(lap.tyre_wear?.[key])
        : (() => {
            const values = Object.values(lap.tyre_wear ?? {})
              .map(Number)
              .filter(Number.isFinite);
            return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
          })(),
    ),
    borderColor: color,
    backgroundColor: `${color}22`,
    tension: 0.4,
    fill: false,
    borderWidth: 2,
    ...(dashed ? { borderDash: [6, 4] } : {}),
    segment: { borderColor: (context: any) => wearColor(context.p1.parsed.y, color) },
    pointBackgroundColor: (context: any) => wearColor(context.parsed.y, color),
  });
  const tyreChart = useMemo(
    () =>
      config(
        "line",
        [
          wearDataset("FL", "FL", "#51cf66"),
          wearDataset("FR", "FR", "#ffd43b"),
          wearDataset("RL", "RL", "#a78bfa"),
          wearDataset("RR", "RR", "#ff922b"),
          wearDataset("Average", null, "#f4f4f5", true),
          ...drivers.map((driver: any, index: number) =>
            comparisonDataset(driver, labels, "average tyre wear", COLORS[index]!, (lap) => {
              const values = Object.values(lap?.tyre_wear ?? {})
                .map(Number)
                .filter(Number.isFinite);
              return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
            }),
          ),
        ],
        false,
        { min: 0, ticks: { stepSize: 20 }, title: { display: true, text: "Wear %" } },
      ),
    [session.id, selected],
  );

  const sectors = ["s1", "s2", "s3"] as const;
  const sectorValues = [
    ...laps.flatMap((lap) => sectors.map((key) => timeToSeconds(lap[key]))),
    ...drivers.flatMap((driver: any) =>
      driver.lap_history.flatMap((lap: any) => sectors.map((key) => timeToSeconds(lap[key]))),
    ),
  ];
  const sectorChart = useMemo(
    () =>
      config(
        "line",
        [
          ...sectors.map((key, index) => ({
            label: key.toUpperCase(),
            data: laps.map((lap) => timeToSeconds(lap[key])),
            borderColor: ["rgba(102,126,234,.8)", "rgba(255,107,107,.8)", "rgba(81,207,102,.8)"][
              index
            ],
            backgroundColor: "rgba(102,126,234,.1)",
            tension: 0.4,
            fill: false,
            spanGaps: false,
            borderWidth: 2,
          })),
          ...drivers.flatMap((driver: any, driverIndex: number) =>
            sectors.map((key, sectorIndex) => ({
              label: `${driver.name} · S${sectorIndex + 1}`,
              data: comparisonDataset(driver, labels, key, COLORS[driverIndex]!, (lap) =>
                timeToSeconds(lap?.[key]),
              ).data,
              borderColor: COLORS[driverIndex]!,
              backgroundColor: `${COLORS[driverIndex]}22`,
              tension: 0.4,
              fill: false,
              spanGaps: false,
              borderWidth: 1.5,
              borderDash: [4, 3],
            })),
          ),
        ],
        true,
        {
          ...averageBounds(sectorValues, 0.25, 1),
          ticks: {
            maxTicksLimit: 4,
            stepSize: 0.25,
            callback: (value: unknown) => secondsToTime(value),
          },
        },
      ),
    [session.id, selected],
  );

  const ersChart = useMemo(
    () =>
      config("bar", [
        {
          label: "Deployed",
          data: laps.map((lap) => Number(lap.ers_deployed_j || 0) / 1e6),
          borderColor: "#667eea",
          backgroundColor: "rgba(102,126,234,.75)",
          borderWidth: 1,
        },
        {
          label: "Remaining",
          data: laps.map((lap) => Number(lap.ers_remaining_j || 0) / 1e6),
          borderColor: "#ff6b6b",
          backgroundColor: "rgba(255,107,107,.75)",
          borderWidth: 1,
        },
        ...drivers.flatMap((driver: any, index: number) =>
          ["ers_deployed_j", "ers_remaining_j"].map((key, fieldIndex) => ({
            label: `${driver.name} · ${fieldIndex ? "Remaining" : "Deployed"}`,
            data: labels.map((number) => {
              const lap = driver.lap_history.find((entry: any) => Number(entry.lap) === number);
              return lap ? Number(lap[key] || 0) / 1e6 : null;
            }),
            backgroundColor: `${COLORS[index]}${fieldIndex ? "55" : "aa"}`,
            borderColor: COLORS[index]!,
            borderWidth: 1,
          })),
        ),
      ]),
    [session.id, selected],
  );

  if (!laps.length) {
    return (
      <div className="nt-empty">
        No lap-by-lap summary is stored for this session. Result summaries remain available in the
        other sections.
      </div>
    );
  }
  return (
    <div className="native-telemetry">
      <div className="nt-driver-choices" aria-label="Compare drivers on graphs">
        <span className="nt-info-label">Compare drivers</span>
        {rivals.map((driver: any) => {
          const index = selected.indexOf(driver.name);
          const active = index >= 0;
          return (
            <button
              key={driver.name}
              type="button"
              className="nt-driver-choice"
              aria-pressed={active}
              disabled={!active && selected.length >= MAX_RIVALS}
              style={{ "--driver-color": COLORS[index >= 0 ? index : 0] } as any}
              onClick={() =>
                setSelected((current) =>
                  active
                    ? current.filter((name) => name !== driver.name)
                    : [...current, driver.name],
                )
              }
            >
              {driver.position ? `P${driver.position} · ` : ""}
              {driver.name}
            </button>
          );
        })}
        {!rivals.length && (
          <span className="nt-info-label">No opponent lap history in this session.</span>
        )}
      </div>
      <div className="nt-overlay-guide">
        <strong>Overlay guide</strong>
        <span className="nt-overlay-item">SC / VSC / Red Flag shaded periods</span>
        <span className="nt-overlay-item">
          <i className="nt-overlay-line" />
          Pit stop
        </span>
        <span className="nt-overlay-item" style={{ color: "#ffb020" }}>
          <i className="nt-overlay-line" />
          ERS
        </span>
        <span className="nt-overlay-item" style={{ color: "#5ad1ff" }}>
          <i className="nt-overlay-line" />
          DRS
        </span>
        <span className="nt-overlay-item" style={{ color: "#ff5252" }}>
          <i className="nt-overlay-line" />
          Engine
        </span>
        <span className="nt-overlay-item" style={{ color: "#c084fc" }}>
          <i className="nt-overlay-line" />
          Gearbox
        </span>
        <span className="nt-overlay-item" style={{ color: "#9aff9a" }}>
          <i className="nt-overlay-line" />
          Aero
        </span>
      </div>
      <div className="nt-charts nt-metrics">
        <NativeChartCard
          id="lapTimesChart"
          title="Lap Times"
          config={lapChart}
          plugins={[...plugins, ...fastestPlugin]}
        />
        <NativeChartCard
          id="paceDeltaChart"
          title="Pace vs Field Median (Δ seconds)"
          config={paceChart}
          plugins={[pits]}
        />
        <NativeChartCard
          id="fuelChart"
          title="Fuel Level"
          config={fuelChart}
          plugins={[...plugins, ...fastestPlugin]}
        />
        <NativeChartCard
          id="fuelConsumptionChart"
          title="Fuel Consumed Per Lap"
          config={consumptionChart}
          plugins={[...plugins, ...fastestPlugin]}
        />
        <NativeChartCard
          id="ersChart"
          title="ERS Deployment"
          config={ersChart}
          plugins={plugins}
          wide
        />
        <NativeChartCard
          id="tireWearChart"
          title="Tyre Wear by Wheel & Average"
          config={tyreChart}
          plugins={[...plugins, ...fastestPlugin]}
          wide
        />
        <NativeChartCard
          id="sectorChart"
          title="Sector Times Comparison"
          config={sectorChart}
          plugins={[...plugins, ...fastestPlugin]}
          wide
        />
      </div>
    </div>
  );
}
