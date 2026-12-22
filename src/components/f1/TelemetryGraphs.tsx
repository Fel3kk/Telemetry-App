import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChartConfiguration, ChartDataset, Plugin } from "chart.js";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { NativeChartCard } from "./NativeChartCard";
import { averageBounds, pitLinesPlugin, secondsToTime, telemetryStatusPlugin, timeToSeconds } from "@/lib/native-chart-utils";
import {
  decodePngtLap,
  type PngtArchive,
  type PngtLap,
} from "@/lib/pngt-telemetry";

const COLORS = ["#4ea0ff", "#ffc847", "#c084fc"];
const MAX_RIVALS = 3;

function numeric(value: unknown) { const n = Number(value); return Number.isFinite(n) ? n : null; }
function comparisonDataset(driver: any, laps: number[], label: string, color: string, read: (lap: any) => number | null) {
  const byLap = new Map(driver.lap_history.map((lap: any) => [Number(lap.lap), lap]));
  return { label: `${driver.name} · ${label}`, data: laps.map((lap) => read(byLap.get(lap))), borderColor: color, backgroundColor: `${color}22`, tension: .4, fill: false, spanGaps: false, borderWidth: 2, pointRadius: 1 };
}

type TracePoint = { x: number; y: number };
type TraceDataset = ChartDataset<"line", TracePoint[]>;
type TraceHoverValue = { label: string; value: string; color: string };
type TraceHoverReadout = { chartId: string; time: number; values: TraceHoverValue[] };
type TraceHoverHandler = (
  chartId: string,
  readout: Omit<TraceHoverReadout, "chartId"> | null,
) => void;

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
    pointHitRadius: 8,
    tension: 0,
    fill: false,
    spanGaps: false,
    ...options,
  };
}

function traceChartConfig(
  datasets: TraceDataset[],
  minTime: number,
  maxTime: number,
  yScale: Record<string, unknown>,
  extraScales: Record<string, unknown> = {},
  readout?: {
    chartId: string;
    onHover: TraceHoverHandler;
    formatValue: (value: number) => string;
  },
): ChartConfiguration<"line", TracePoint[]> {
  return {
    type: "line",
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false, axis: "x" },
      parsing: false,
      plugins: {
        legend: { display: true, position: "top", labels: { boxWidth: 12, padding: 10 } },
        tooltip: readout
          ? {
              enabled: false,
              mode: "index",
              intersect: false,
              external: ({ tooltip }) => {
                const points = tooltip.dataPoints;
                const firstPoint = points[0];
                if (tooltip.opacity === 0 || !firstPoint) {
                  readout.onHover(readout.chartId, null);
                  return;
                }

                readout.onHover(readout.chartId, {
                  time: firstPoint.parsed.x,
                  values: points.flatMap((point) => {
                    const value = point.parsed.y;
                    if (typeof value !== "number" || !Number.isFinite(value)) return [];
                    const color = point.dataset.borderColor;
                    return [{
                      label: point.dataset.label ?? "Signal",
                      value: readout.formatValue(value),
                      color: typeof color === "string" ? color : "#e7e7ec",
                    }];
                  }),
                });
              },
            }
          : { mode: "index", intersect: false },
      },
      scales: {
        x: {
          type: "linear",
          min: minTime,
          max: maxTime,
          title: { display: true, text: "Lap time (s)" },
          ticks: { maxTicksLimit: 9 },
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
  comparisonArchive?: PngtArchive | null;
  comparisonSessionId?: string | null;
  comparisonSessionLabel?: string | null;
  comparisonLoading?: boolean;
}) {
  const [driverIndex, setDriverIndex] = useState<number | null>(null);
  const [lapNumber, setLapNumber] = useState<number | null>(null);
  const [comparisonLapNumber, setComparisonLapNumber] = useState<number | null>(null);
  const [visibleWindow, setVisibleWindow] = useState({ start: 0, end: 1 });
  const [hoverReadout, setHoverReadout] = useState<TraceHoverReadout | null>(null);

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
  }, [
    driverIndex,
    lapNumber,
    comparisonLapNumber,
    visibleWindow.start,
    visibleWindow.end,
  ]);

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
    () =>
      [...(comparisonDriver?.laps ?? [])].sort((a, b) => a.lap_number - b.lap_number),
    [comparisonDriver],
  );
  const lap =
    driverLaps.find((entry) => entry.lap_number === lapNumber) ??
    driverLaps.find((entry) => entry.is_good) ??
    driverLaps[0] ??
    null;
  const lapIndex = lap ? driverLaps.findIndex((entry) => entry.lap_number === lap.lap_number) : -1;
  const comparisonLap = comparisonSessionId
    ? (
        comparisonDriverLaps.find((entry) => entry.lap_number === comparisonLapNumber) ??
        comparisonDriverLaps.find((entry) => entry.is_good) ??
        comparisonDriverLaps[0] ??
        null
      )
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
  const comparisonSourceLabel = comparisonSessionLabel || sessionLabel;
  const lapLabel = lap ? `${sessionLabel ? `${sessionLabel} · ` : ""}Lap ${lap.lap_number}` : "Lap";
  const comparisonLabel = comparisonLap
    ? `${comparisonSourceLabel ? `${comparisonSourceLabel} · ` : ""}Lap ${comparisonLap.lap_number}`
    : "Comparison";
  const sessionTypeLabel = sessionLabel?.split(" · ", 1)[0] ?? "";
  const canUseLapForErs =
    /^(race|sprint)$/i.test(sessionCategory) &&
    !/qual|shootout|practice|time.?trial|^(q[123]|fp[123])$/i.test(sessionTypeLabel);
  const comparisonArchiveUnavailable = Boolean(
    comparisonSessionId && !comparisonLoading && !comparisonArchive,
  );
  const comparisonArchiveHasNoLaps = Boolean(
    comparisonSessionId &&
      !comparisonLoading &&
      comparisonArchive &&
      !comparisonDriverLaps.length,
  );
  const selectLap = (nextLap: PngtLap | undefined) => {
    if (!nextLap) return;
    setLapNumber(nextLap.lap_number);
    if (!comparisonSessionId) {
      setComparisonLapNumber((selected) => (selected === nextLap.lap_number ? null : selected));
    }
    setVisibleWindow({ start: 0, end: 1 });
  };
  const zoomBy = (factor: number) => {
    setVisibleWindow(({ start, end }) => {
      const currentSize = end - start;
      const nextSize = Math.max(0.08, Math.min(1, currentSize * factor));
      const nextStart = Math.max(0, Math.min(1 - nextSize, (start + end - nextSize) / 2));
      return { start: nextStart, end: nextStart + nextSize };
    });
  };
  const panBy = (direction: -1 | 1) => {
    setVisibleWindow(({ start, end }) => {
      const size = end - start;
      const nextStart = Math.max(0, Math.min(1 - size, start + size * 0.25 * direction));
      return { start: nextStart, end: nextStart + size };
    });
  };
  const pedalConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(
                `${lapLabel} · Throttle (%)`,
                telemetry.throttle,
                telemetry.timeSeconds,
                "#20bd63",
              ),
              traceDataset(
                `${lapLabel} · Brake (%)`,
                telemetry.brake,
                telemetry.timeSeconds,
                "#f04444",
              ),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      `${comparisonLabel} · Throttle (%)`,
                      comparisonTelemetry.throttle,
                      comparisonTelemetry.timeSeconds,
                      "#62e89a",
                      { borderDash: [6, 4] },
                    ),
                    traceDataset(
                      `${comparisonLabel} · Brake (%)`,
                      comparisonTelemetry.brake,
                      comparisonTelemetry.timeSeconds,
                      "#ff8585",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            minTime,
            chartMaxTime,
            { min: 0, max: 100, title: { display: true, text: "Input (%)" } },
            {},
            { chartId: "lapInputs", onHover: reportTraceHover, formatValue: (value) => `${value.toFixed(0)}%` },
          )
        : undefined,
    [telemetry, comparisonTelemetry, lapLabel, comparisonLabel, minTime, chartMaxTime, reportTraceHover],
  );
  const speedConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(
                `${lapLabel} · Speed (km/h)`,
                telemetry.speed,
                telemetry.timeSeconds,
                "#18a9e0",
              ),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      `${comparisonLabel} · Speed (km/h)`,
                      comparisonTelemetry.speed,
                      comparisonTelemetry.timeSeconds,
                      "#80ceef",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            minTime,
            chartMaxTime,
            { min: 0, title: { display: true, text: "km/h" } },
            {},
            { chartId: "lapSpeed", onHover: reportTraceHover, formatValue: (value) => `${value.toFixed(0)} km/h` },
          )
        : undefined,
    [telemetry, comparisonTelemetry, lapLabel, comparisonLabel, minTime, chartMaxTime, reportTraceHover],
  );
  const ersModeConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(
                `${lapLabel} · ERS mode`,
                telemetry.ersMode,
                telemetry.timeSeconds,
                "#f1c40f",
                { stepped: "after" },
              ),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      `${comparisonLabel} · ERS mode`,
                      comparisonTelemetry.ersMode,
                      comparisonTelemetry.timeSeconds,
                      "#ffe27a",
                      { stepped: "after", borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            minTime,
            chartMaxTime,
            {
              min: 0,
              max: 3,
              ticks: { stepSize: 1, callback: (value: string | number) => `Mode ${value}` },
              title: { display: true, text: "ERS mode" },
            },
            {},
            { chartId: "lapErsMode", onHover: reportTraceHover, formatValue: (value) => `Mode ${Math.round(value)}` },
          )
        : undefined,
    [telemetry, comparisonTelemetry, lapLabel, comparisonLabel, minTime, chartMaxTime, reportTraceHover],
  );
  const energyStoredConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(
                `${lapLabel} · Energy stored (%)`,
                telemetry.ersStorePercent,
                telemetry.timeSeconds,
                "#ff8c42",
              ),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      `${comparisonLabel} · Energy stored (%)`,
                      comparisonTelemetry.ersStorePercent,
                      comparisonTelemetry.timeSeconds,
                      "#ffc08e",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            minTime,
            chartMaxTime,
            { min: 0, max: 100, title: { display: true, text: "Energy stored (%)" } },
            {},
            { chartId: "lapEnergyStored", onHover: reportTraceHover, formatValue: (value) => `${value.toFixed(1)}%` },
          )
        : undefined,
    [telemetry, comparisonTelemetry, lapLabel, comparisonLabel, minTime, chartMaxTime, reportTraceHover],
  );
  const gearConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(`${lapLabel} · Gear`, telemetry.gear, telemetry.timeSeconds, "#a0a0a0", {
                stepped: "after",
              }),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      `${comparisonLabel} · Gear`,
                      comparisonTelemetry.gear,
                      comparisonTelemetry.timeSeconds,
                      "#d2d2d2",
                      { stepped: "after", borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            minTime,
            chartMaxTime,
            {
              min: 0,
              max: 8,
              ticks: { stepSize: 1 },
              title: { display: true, text: "Gear" },
            },
            {},
            { chartId: "lapGear", onHover: reportTraceHover, formatValue: (value) => `${Math.round(value)}` },
          )
        : undefined,
    [telemetry, comparisonTelemetry, lapLabel, comparisonLabel, minTime, chartMaxTime, reportTraceHover],
  );
  const steeringConfig = useMemo(
    () =>
      telemetry
        ? traceChartConfig(
            [
              traceDataset(
                `${lapLabel} · Steering (%)`,
                telemetry.steering,
                telemetry.timeSeconds,
                "#a78bfa",
              ),
              ...(comparisonTelemetry
                ? [
                    traceDataset(
                      `${comparisonLabel} · Steering (%)`,
                      comparisonTelemetry.steering,
                      comparisonTelemetry.timeSeconds,
                      "#d4c3ff",
                      { borderDash: [6, 4] },
                    ),
                  ]
                : []),
            ],
            minTime,
            chartMaxTime,
            { min: -100, max: 100, title: { display: true, text: "Steering (%)" } },
            {},
            { chartId: "lapSteering", onHover: reportTraceHover, formatValue: (value) => `${value.toFixed(0)}%` },
          )
        : undefined,
    [telemetry, comparisonTelemetry, lapLabel, comparisonLabel, minTime, chartMaxTime, reportTraceHover],
  );

  const renderReadout = (chartId: string) => {
    const readout = hoverReadout?.chartId === chartId ? hoverReadout : null;
    return (
      <div className="nt-trace-readout" aria-live="polite">
        <strong>{readout ? `At ${readout.time.toFixed(2)} s` : "Hover over the graph to inspect values"}</strong>
        {readout?.values.map((entry, index) => (
          <span className="nt-trace-readout-value" key={`${entry.label}-${index}`}>
            <i className="nt-trace-readout-swatch" style={{ backgroundColor: entry.color }} aria-hidden="true" />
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
          <p>
            Signals are aligned by elapsed time.
            {comparisonLap
              ? ` Solid: ${lapLabel}; dashed: ${comparisonLabel}.`
              : " Select another saved lap to compare."}
          </p>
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
        <div className="nt-traces">
          {decodedComparison.error && (
            <div className="nt-error" role="alert">
              Could not decode comparison lap: {decodedComparison.error}
            </div>
          )}
          <div className="nt-trace-zoom" aria-label="Graph zoom controls">
            <button
              type="button"
              className="nt-button"
              aria-label="Pan graph earlier"
              disabled={visibleWindow.start <= 0}
              onClick={() => panBy(-1)}
            >
              Earlier
            </button>
            <button
              type="button"
              className="nt-button"
              aria-label="Zoom out"
              disabled={visibleWindow.start === 0 && visibleWindow.end === 1}
              onClick={() => zoomBy(1.4)}
            >
              Zoom out
            </button>
            <span className="nt-trace-zoom-range">
              {minTime.toFixed(1)}–{chartMaxTime.toFixed(1)} s
            </span>
            <button
              type="button"
              className="nt-button"
              aria-label="Zoom in"
              disabled={visibleWindow.end - visibleWindow.start <= 0.08}
              onClick={() => zoomBy(0.7)}
            >
              Zoom in
            </button>
            <button
              type="button"
              className="nt-button"
              aria-label="Pan later"
              disabled={visibleWindow.end >= 1}
              onClick={() => panBy(1)}
            >
              Later
            </button>
            <button
              type="button"
              className="nt-button"
              aria-label="Reset graph zoom"
              disabled={visibleWindow.start === 0 && visibleWindow.end === 1}
              onClick={() => setVisibleWindow({ start: 0, end: 1 })}
            >
              Reset
            </button>
          </div>
          <NativeChartCard id="lapInputs" title="Throttle & brake" config={pedalConfig} chartFooter={renderReadout("lapInputs")} />
          <NativeChartCard id="lapSpeed" title="Speed" config={speedConfig} chartFooter={renderReadout("lapSpeed")} />
          <NativeChartCard id="lapErsMode" title="ERS mode" config={ersModeConfig} chartFooter={renderReadout("lapErsMode")} />
          <NativeChartCard id="lapEnergyStored" title="Energy stored" config={energyStoredConfig} chartFooter={renderReadout("lapEnergyStored")} />
          <NativeChartCard id="lapGear" title="Gear" config={gearConfig} chartFooter={renderReadout("lapGear")} />
          <NativeChartCard id="lapSteering" title="Steering" config={steeringConfig} chartFooter={renderReadout("lapSteering")} />
        </div>
      ) : (
        <div className="nt-empty">No usable lap samples are available in this archive.</div>
      )}
    </section>
  );
}

export function TelemetryGraphs({
  session,
}: {
  session: any;
}) {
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

  if (!laps.length) {
    return (
      <div className="nt-empty">
        No lap-by-lap summary is stored for this session. Result summaries remain available in the
        other sections.
      </div>
    );
  }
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
