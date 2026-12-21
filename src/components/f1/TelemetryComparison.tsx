import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { getActiveCareer } from "@/lib/career";
import { comparisonDetailQuery, comparisonSessionsQuery } from "@/lib/telemetry-comparison-queries";
import {
  compareLaps,
  comparisonChartDomain,
  comparisonDrivers,
  comparisonSummary,
  compoundSequence,
  formatComparisonDelta,
  formatComparisonValue,
  metricValue,
  neutralizationOverlays,
  neutralizationType,
  type ComparisonDriver,
  type ComparisonLapRow,
  type Metric,
  type NeutralizationType,
  type TelemetryLap,
} from "@/lib/telemetry-comparison";
import { canonicalTeam, driverMatches } from "@/lib/driver-identity";
import { COMPOUND_COLOR, compoundText } from "@/lib/strategies";
import { TEAM_COLORS } from "@/lib/team-colors";

const NEUTRALIZATION_COLORS: Record<NeutralizationType, string> = {
  SC: "#f59e0b",
  VSC: "#38bdf8",
  "Red flag": "#ef4444",
};

export function TelemetryComparison(props: { season: number; track: string; cat?: string }) {
  const [owner, setOwner] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setOwner(session?.user.id ?? null);
      setReady(true);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);
  if (!ready) return <p role="status">Loading saved telemetry…</p>;
  if (!owner)
    return <p className="text-muted-foreground">Sign in to compare your saved telemetry.</p>;
  return <ComparisonPanel {...props} owner={owner} />;
}

function ComparisonPanel({
  season,
  track,
  cat,
  owner,
}: {
  season: number;
  track: string;
  cat?: string;
  owner: string;
}) {
  const career = getActiveCareer();
  const sessionsQuery = useQuery(comparisonSessionsQuery(season, track, career, owner));
  const sessions = (sessionsQuery.data ?? []).filter((session) => {
    const label = `${session.category} ${session.session_type ?? ""}`;
    const isSprint = /sprint/i.test(label) && !/shootout|qualifying|quali/i.test(label);
    const isRace = /race/i.test(label) && !isSprint && !/practice|quali|shootout/i.test(label);
    return cat === "Sprint" ? isSprint : isRace;
  });
  const [selected, setSelected] = useState("");
  const sessionId =
    sessions.find((session) => session.id === selected)?.id ??
    sessions.find((session) => /race/i.test(session.category))?.id ??
    sessions[0]?.id ??
    "";
  const detail = useQuery({
    ...comparisonDetailQuery(sessionId, owner, career),
    enabled: Boolean(sessionId),
  });
  const [rivalName, setRivalName] = useState("");
  const [cleanOnly, setCleanOnly] = useState(false);
  const [activeLap, setActiveLap] = useState<number | null>(null);
  const drivers = useMemo(() => (detail.data ? comparisonDrivers(detail.data) : []), [detail.data]);
  const player = drivers.find((driver) =>
    driverMatches(driver.name, detail.data?.race_story?.player_name || detail.data?.driver_name),
  );
  const rivals = drivers.filter((driver) => driver !== player);
  const rival = rivals.find((driver) => driver.name === rivalName) ?? rivals[0];
  const rows = useMemo(
    () => (player && rival ? compareLaps(player, rival, "lap_time", cleanOnly) : []),
    [player, rival, cleanOnly],
  );
  const neutralizationMarkers = useMemo(() => neutralizationOverlays(rows), [rows]);
  const summary = useMemo(() => comparisonSummary(rows), [rows]);
  const lapTimeDomain = useMemo(() => comparisonChartDomain(rows, "lap_time"), [rows]);
  const deltaDomain = useMemo(() => comparisonChartDomain(rows, "delta"), [rows]);

  useEffect(() => setActiveLap(null), [sessionId, rival?.name, cleanOnly]);

  if (sessionsQuery.isPending) return <p role="status">Loading weekend sessions…</p>;
  if (sessionsQuery.isError)
    return (
      <div role="alert" className="flex items-center gap-3 text-destructive">
        Weekend sessions could not load: {sessionsQuery.error.message}
        <Button variant="outline" onClick={() => sessionsQuery.refetch()}>
          <RefreshCw />
          Retry
        </Button>
      </div>
    );
  if (!sessions.length)
    return <p className="text-muted-foreground">No sessions uploaded for this weekend.</p>;

  return (
    <section className="min-w-0 space-y-4" aria-label="Telemetry comparison">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-xs text-muted-foreground">
          Session
          <select
            aria-label="Comparison session"
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-foreground"
            value={sessionId}
            onChange={(event) => {
              setSelected(event.target.value);
              setRivalName("");
            }}
          >
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.session_type || session.category}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-xs text-muted-foreground">
          Rival
          <select
            aria-label="Comparison rival"
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-foreground"
            value={rival?.name ?? ""}
            onChange={(event) => setRivalName(event.target.value)}
          >
            {rivals.map((driver) => (
              <option key={driver.name} value={driver.name}>
                {driver.name}
                {driver.team ? ` · ${canonicalTeam(driver.team)}` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="space-y-2 rounded-lg border border-border/70 bg-card/30 p-3">
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            checked={cleanOnly}
            onChange={(event) => setCleanOnly(event.target.checked)}
            className="mt-0.5 size-4 accent-primary"
          />
          <span>Exclude SC, VSC, red-flag, pit, in-lap, and out-lap data from comparison</span>
        </label>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs" aria-label="Track status legend">
          <span className="font-semibold text-muted-foreground">Track-status overlays</span>
          {(["SC", "VSC", "Red flag"] as const).map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <i
                className="h-3 w-1 rounded-full"
                style={{ backgroundColor: NEUTRALIZATION_COLORS[status] }}
                aria-hidden="true"
              />
              {status === "SC" ? "Safety car" : status === "VSC" ? "Virtual safety car" : status}
            </span>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Shaded bands cover laps with a recorded status; consecutive laps with the same status join
          into one span. The clean-lap option removes affected times from the comparison but keeps
          the bands visible.
        </p>
      </div>
      {detail.isPending ? (
        <p role="status">Loading session telemetry…</p>
      ) : detail.isError ? (
        <div role="alert" className="flex items-center gap-3 text-destructive">
          Session could not load.
          <Button variant="outline" onClick={() => detail.refetch()}>
            <RefreshCw />
            Retry
          </Button>
        </div>
      ) : !player || !rival ? (
        <p className="text-muted-foreground">
          This session has no saved lap telemetry for a player and rival pair.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <DriverSummaryCard driver={player} label="You" />
            <DriverSummaryCard driver={rival} label="Rival" />
          </div>
          <HeadToHeadSummary summary={summary} />
          {rows.some((row) => row.player != null || row.rival != null) ? (
            <div className="space-y-3">
              <section className="min-w-0 rounded-xl border border-border/80 bg-card/40 p-3 sm:p-4">
                <h3 className="text-base font-bold">Lap times</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Each driver’s recorded time by lap. Scale uses clean laps.
                </p>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs">
                  {[player, rival].map((driver) => (
                    <span key={driver.name} className="inline-flex items-center gap-2">
                      <i
                        className="h-0.5 w-4 rounded-full"
                        style={{ backgroundColor: teamColor(driver) }}
                        aria-hidden="true"
                      />
                      {driver.name}
                    </span>
                  ))}
                </div>
                <div className="mt-2 h-56 min-w-0 sm:h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={rows}
                      margin={{ top: 12, right: 8, left: 0, bottom: 8 }}
                      onMouseMove={(state) => {
                        const lap = Number(state?.activeLabel);
                        if (Number.isInteger(lap) && lap > 0) setActiveLap(lap);
                      }}
                      onMouseLeave={() => setActiveLap(null)}
                    >
                      <CartesianGrid stroke="var(--border)" />
                      <XAxis
                        dataKey="lap"
                        type="number"
                        scale="linear"
                        domain={["dataMin - 0.5", "dataMax + 0.5"]}
                        allowDecimals={false}
                        interval="preserveStartEnd"
                        minTickGap={16}
                        stroke="var(--muted-foreground)"
                        tick={{ fontSize: 11 }}
                        tickLine={false}
                      />
                      <YAxis
                        width={70}
                        domain={lapTimeDomain ?? ["auto", "auto"]}
                        allowDataOverflow
                        stroke="var(--muted-foreground)"
                        tick={{ fontSize: 10 }}
                        tickLine={false}
                        tickFormatter={(value) => formatComparisonValue(Number(value), "lap_time")}
                      />
                      <Tooltip
                        itemStyle={{ color: "var(--foreground)" }}
                        labelStyle={{ color: "var(--foreground)", fontWeight: 600 }}
                        contentStyle={{
                          background: "var(--popover)",
                          borderColor: "var(--border)",
                          color: "var(--foreground)",
                        }}
                        labelFormatter={(value) => comparisonLapLabel(value, rows)}
                        formatter={(value, name) => [
                          formatComparisonValue(
                            typeof value === "number" ? value : null,
                            "lap_time",
                          ),
                          name,
                        ]}
                      />
                      {neutralizationMarkers.map(({ startLap, endLap, status }) => (
                        <ReferenceArea
                          key={`${startLap}-${endLap}-${status}`}
                          x1={startLap - 0.5}
                          x2={endLap + 0.5}
                          fill={NEUTRALIZATION_COLORS[status]}
                          fillOpacity={0.12}
                          stroke={NEUTRALIZATION_COLORS[status]}
                          strokeOpacity={0.5}
                        />
                      ))}
                      {activeLap != null && (
                        <ReferenceLine
                          x={activeLap}
                          stroke="var(--foreground)"
                          strokeDasharray="4 4"
                          strokeOpacity={0.75}
                        />
                      )}
                      <Line
                        dataKey="player"
                        name={player.name}
                        stroke={teamColor(player)}
                        strokeWidth={2.5}
                        dot={false}
                        activeDot={{ r: 5 }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                      <Line
                        dataKey="rival"
                        name={rival.name}
                        stroke={teamColor(rival)}
                        strokeWidth={2.5}
                        dot={false}
                        activeDot={{ r: 5 }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <p className="mt-1 text-center text-xs text-muted-foreground">Lap</p>
              </section>

              <section className="min-w-0 rounded-xl border border-border/80 bg-card/40 p-3 sm:p-4">
                <h3 className="text-base font-bold">Pace delta</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  You − rival · negative means you were faster · scale uses clean laps
                </p>
                {rows.some((row) => row.delta != null) ? (
                  <>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs">
                      <span className="inline-flex items-center gap-2">
                        <i className="size-3 rounded-sm bg-emerald-500" aria-hidden="true" />
                        You faster
                      </span>
                      <span className="inline-flex items-center gap-2">
                        <i className="size-3 rounded-sm bg-red-500" aria-hidden="true" />
                        Rival faster
                      </span>
                    </div>
                    <div className="mt-2 h-56 min-w-0 sm:h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={rows}
                          margin={{ top: 12, right: 8, left: 12, bottom: 8 }}
                          onMouseMove={(state) => {
                            const lap = Number(state?.activeLabel);
                            if (Number.isInteger(lap) && lap > 0) setActiveLap(lap);
                          }}
                          onMouseLeave={() => setActiveLap(null)}
                        >
                          <CartesianGrid stroke="var(--border)" />
                          <XAxis
                            dataKey="lap"
                            type="number"
                            scale="linear"
                            domain={["dataMin - 0.5", "dataMax + 0.5"]}
                            allowDecimals={false}
                            interval="preserveStartEnd"
                            minTickGap={16}
                            stroke="var(--muted-foreground)"
                            tick={{ fontSize: 11 }}
                            tickLine={false}
                          />
                          <YAxis
                            width={80}
                            tickMargin={8}
                            domain={deltaDomain ?? ["auto", "auto"]}
                            allowDataOverflow
                            stroke="var(--muted-foreground)"
                            tick={{ fontSize: 11 }}
                            tickLine={false}
                            tickFormatter={(value) =>
                              `${Number(value) > 0 ? "+" : ""}${Number(value).toFixed(2)}s`
                            }
                          />
                          <Tooltip
                            itemStyle={{ color: "#ffffff" }}
                            labelStyle={{ color: "#ffffff", fontWeight: 700 }}
                            contentStyle={{
                              background: "var(--popover)",
                              borderColor: "var(--border)",
                              color: "#ffffff",
                            }}
                            content={({ active, payload, label }) => {
                              const value = payload?.[0]?.value;
                              const delta = typeof value === "number" ? value : Number(value);
                              if (!active || !Number.isFinite(delta)) return null;
                              const faster = delta < 0;
                              const slower = delta > 0;
                              const badgeColor = faster
                                ? "#3ddc84"
                                : slower
                                  ? "#ff2d2d"
                                  : "#ffffff";
                              const badgeLabel = faster
                                ? "YOU FASTER"
                                : slower
                                  ? "RIVAL FASTER"
                                  : "EVEN";
                              return (
                                <div
                                  className="rounded-lg border border-white/15 bg-[#09090b] px-3 py-2 shadow-xl"
                                  style={{ color: "#ffffff" }}
                                >
                                  <p className="text-xs font-bold text-white">Lap {label}</p>
                                  <p className="mt-1 text-[10px] text-white/70">You − rival</p>
                                  <p className="font-mono text-lg font-bold tabular-nums text-white">
                                    {formatComparisonDelta(delta, "lap_time")}
                                  </p>
                                  <span
                                    className="mt-1 inline-flex rounded-full px-2 py-0.5 font-mono text-[10px] font-bold"
                                    style={{
                                      color: badgeColor,
                                      backgroundColor: `${badgeColor}22`,
                                      border: `1px solid ${badgeColor}66`,
                                    }}
                                  >
                                    {badgeLabel}
                                  </span>
                                </div>
                              );
                            }}
                          />
                          <ReferenceLine y={0} stroke="var(--muted-foreground)" />
                          {neutralizationMarkers.map(({ startLap, endLap, status }) => (
                            <ReferenceArea
                              key={`${startLap}-${endLap}-${status}`}
                              x1={startLap - 0.5}
                              x2={endLap + 0.5}
                              fill={NEUTRALIZATION_COLORS[status]}
                              fillOpacity={0.12}
                              stroke={NEUTRALIZATION_COLORS[status]}
                              strokeOpacity={0.5}
                            />
                          ))}
                          {activeLap != null && (
                            <ReferenceLine
                              x={activeLap}
                              stroke="var(--foreground)"
                              strokeDasharray="4 4"
                              strokeOpacity={0.75}
                            />
                          )}
                          <Bar
                            dataKey="delta"
                            name="You − rival"
                            barSize={16}
                            isAnimationActive={false}
                          >
                            {rows.map((row) => (
                              <Cell key={row.lap} fill={paceColor(row.delta)} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="mt-1 text-center text-xs text-muted-foreground">Lap</p>
                  </>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">
                    No laps have times recorded for both drivers.
                  </p>
                )}
              </section>
            </div>
          ) : (
            <p className="text-muted-foreground">Lap times were not recorded for this pair.</p>
          )}
          <LapMatrix rows={rows} playerName={player.name} rivalName={rival.name} />
        </>
      )}
    </section>
  );
}

function comparisonLapLabel(value: unknown, rows: ComparisonLapRow[]) {
  const row = rows.find((item) => item.lap === Number(value));
  const statuses: string[] = [];
  const playerStatus = neutralizationType(row?.playerNeutralization);
  const rivalStatus = neutralizationType(row?.rivalNeutralization);
  if (playerStatus) statuses.push(`You: ${playerStatus}`);
  if (rivalStatus) statuses.push(`Rival: ${rivalStatus}`);
  return statuses.length ? `Lap ${value} · ${statuses.join(" · ")}` : `Lap ${value}`;
}

function DriverSummaryCard({ driver, label }: { driver: ComparisonDriver; label: string }) {
  const compounds = compoundSequence(driver);
  const teamColorValue = teamColor(driver);
  return (
    <article
      className="min-w-0 rounded-lg border border-border bg-card/40 p-3"
      style={{ borderTop: `3px solid ${teamColorValue}` }}
      aria-label={`${label}: ${driver.name}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
            {label}
          </div>
          <h2 className="truncate text-base font-black">{driver.name}</h2>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span
          className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
          style={{
            borderColor: `${teamColorValue}80`,
            backgroundColor: `${teamColorValue}18`,
            color: teamColorValue,
          }}
        >
          {driver.team ? canonicalTeam(driver.team) : "Team not recorded"}
        </span>
        {compounds.length ? (
          compounds.map((compound, index) => (
            <CompoundBadge key={`${compound}-${index}`} compound={compound} />
          ))
        ) : (
          <span className="text-[10px] text-muted-foreground">Tyre compound not recorded</span>
        )}
      </div>
    </article>
  );
}

function HeadToHeadSummary({ summary }: { summary: ReturnType<typeof comparisonSummary> }) {
  const averageLabel =
    summary.averageDelta == null
      ? "No paired pace data"
      : summary.averageDelta < 0
        ? `${Math.abs(summary.averageDelta).toFixed(3)} s faster per lap`
        : summary.averageDelta > 0
          ? `${summary.averageDelta.toFixed(3)} s slower per lap`
          : "Even average pace";
  const bestLapLabel =
    summary.bestLapGap == null
      ? "Unavailable"
      : `${formatComparisonDelta(summary.bestLapGap, "lap_time")} ${summary.bestLapGap < 0 ? "(you faster)" : summary.bestLapGap > 0 ? "(rival faster)" : "(tie)"}`;
  return (
    <div className="grid grid-cols-2 gap-2 xl:grid-cols-4" aria-label="Head-to-head summary">
      <SummaryMetric label="Paired laps" value={String(summary.pairedLaps)} />
      <SummaryMetric
        label="Faster vs slower"
        value={`${summary.fasterLaps} vs ${summary.slowerLaps}`}
        hint="Lap-time comparison"
      />
      <SummaryMetric
        label="Average pace"
        value={averageLabel}
        className={
          summary.averageDelta == null
            ? ""
            : summary.averageDelta < 0
              ? "text-emerald-400"
              : summary.averageDelta > 0
                ? "text-red-400"
                : ""
        }
      />
      <SummaryMetric label="Best lap gap" value={bestLapLabel} />
    </div>
  );
}

function SummaryMetric({
  label,
  value,
  hint,
  className = "",
}: {
  label: string;
  value: string;
  hint?: string;
  className?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card/40 px-3 py-2.5">
      <div className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
        {label}
      </div>
      <div className={`mt-1 truncate text-sm font-bold tabular-nums ${className}`}>{value}</div>
      {hint && <div className="text-[9px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function LapMatrix({
  rows,
  playerName,
  rivalName,
}: {
  rows: ComparisonLapRow[];
  playerName: string;
  rivalName: string;
}) {
  const rowsByLap = new Map(rows.map((row) => [row.lap, row]));
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="min-w-[1650px] w-full text-right text-xs tabular-nums">
        <caption className="sr-only">
          Lap, sector, tyre, fuel, and ERS comparison for {playerName} and {rivalName}
        </caption>
        <thead className="sticky top-0 bg-background text-muted-foreground">
          <tr>
            <th className="p-2 text-left">Lap</th>
            <th className="p-2">{playerName} lap</th>
            <th className="p-2">{rivalName} lap</th>
            <th className="p-2">Lap Δ</th>
            <th className="p-2">S1 Δ</th>
            <th className="p-2">S2 Δ</th>
            <th className="p-2">S3 Δ</th>
            <th className="p-2 text-left">Tyres</th>
            <th className="p-2">FL wear</th>
            <th className="p-2">FR wear</th>
            <th className="p-2">RL wear</th>
            <th className="p-2">RR wear</th>
            <th className="p-2">Fuel level</th>
            <th className="p-2">Fuel burn-off</th>
            <th className="p-2">ERS deployed</th>
            <th className="p-2">ERS remaining</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.lap}
              className={`border-t border-border transition-colors hover:bg-accent/40 ${row.excluded ? "text-muted-foreground" : ""}`}
            >
              <td className="p-2 text-left font-semibold">
                <span>Lap {row.lap}</span>
                {row.playerPit || row.rivalPit ? <StatusBadge>pit</StatusBadge> : null}
                {row.playerNeutralization || row.rivalNeutralization ? (
                  <StatusBadge>
                    {row.playerNeutralization ?? row.rivalNeutralization ?? "Neutralization"}
                  </StatusBadge>
                ) : null}
                {row.playerLap?.in_lap || row.rivalLap?.in_lap ? (
                  <StatusBadge>in-lap</StatusBadge>
                ) : null}
                {row.playerLap?.out_lap || row.rivalLap?.out_lap ? (
                  <StatusBadge>out-lap</StatusBadge>
                ) : null}
                {row.excluded ? <StatusBadge>excluded</StatusBadge> : null}
              </td>
              <td className="p-2 text-replay-player">
                {formatComparisonValue(row.player, "lap_time")}
              </td>
              <td className="p-2 text-replay-rival">
                {formatComparisonValue(row.rival, "lap_time")}
              </td>
              <td className={`p-2 font-semibold ${paceTextColor(row.delta)}`}>
                {paceDeltaLabel(row.delta)}
              </td>
              <SectorDeltaCell playerLap={row.playerLap} rivalLap={row.rivalLap} metric="s1" />
              <SectorDeltaCell playerLap={row.playerLap} rivalLap={row.rivalLap} metric="s2" />
              <SectorDeltaCell playerLap={row.playerLap} rivalLap={row.rivalLap} metric="s3" />
              <td className="p-2 text-left">
                <div className="flex min-w-28 flex-wrap gap-1">
                  <CompoundBadge compound={row.playerLap?.current_tyre_compound} compact />
                  <CompoundBadge compound={row.rivalLap?.current_tyre_compound} compact />
                </div>
              </td>
              {(["FL", "FR", "RL", "RR"] as const).map((corner) => (
                <PairTelemetryCell
                  key={corner}
                  playerLap={row.playerLap}
                  rivalLap={row.rivalLap}
                  metric={`tyre_wear.${corner}`}
                />
              ))}
              <PairTelemetryCell
                playerLap={row.playerLap}
                rivalLap={row.rivalLap}
                metric="fuel_kg"
              />
              <FuelBurnCell
                playerLap={row.playerLap}
                rivalLap={row.rivalLap}
                playerPreviousLap={rowsByLap.get(row.lap - 1)?.playerLap}
                rivalPreviousLap={rowsByLap.get(row.lap - 1)?.rivalLap}
              />
              <PairTelemetryCell
                playerLap={row.playerLap}
                rivalLap={row.rivalLap}
                metric="ers_deployed_j"
              />
              <PairTelemetryCell
                playerLap={row.playerLap}
                rivalLap={row.rivalLap}
                metric="ers_remaining_j"
              />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectorDeltaCell({
  playerLap,
  rivalLap,
  metric,
}: {
  playerLap?: TelemetryLap;
  rivalLap?: TelemetryLap;
  metric: "s1" | "s2" | "s3";
}) {
  const playerValue = metricValue(playerLap, metric);
  const rivalValue = metricValue(rivalLap, metric);
  const delta = playerValue != null && rivalValue != null ? playerValue - rivalValue : null;
  return (
    <td className={`p-2 font-semibold ${paceTextColor(delta)}`}>
      {delta == null ? "—" : paceDeltaLabel(delta)}
    </td>
  );
}

function FuelBurnCell({
  playerLap,
  rivalLap,
  playerPreviousLap,
  rivalPreviousLap,
}: {
  playerLap?: TelemetryLap;
  rivalLap?: TelemetryLap;
  playerPreviousLap?: TelemetryLap;
  rivalPreviousLap?: TelemetryLap;
}) {
  const fuelBurn = (previous?: TelemetryLap, current?: TelemetryLap) => {
    const previousFuel = metricValue(previous, "fuel_kg");
    const currentFuel = metricValue(current, "fuel_kg");
    return previousFuel != null && currentFuel != null ? previousFuel - currentFuel : null;
  };
  const playerBurn = fuelBurn(playerPreviousLap, playerLap);
  const rivalBurn = fuelBurn(rivalPreviousLap, rivalLap);
  const delta = playerBurn != null && rivalBurn != null ? playerBurn - rivalBurn : null;
  return (
    <td className="p-2">
      <div className="whitespace-nowrap">
        <span className="text-replay-player">{formatComparisonValue(playerBurn, "fuel_kg")}</span>
        <span className="text-muted-foreground"> / </span>
        <span className="text-replay-rival">{formatComparisonValue(rivalBurn, "fuel_kg")}</span>
      </div>
      {delta != null && (
        <div className="text-[9px] text-muted-foreground">
          Δ {formatComparisonDelta(delta, "fuel_kg")}
        </div>
      )}
    </td>
  );
}

function PairTelemetryCell({
  playerLap,
  rivalLap,
  metric,
}: {
  playerLap?: TelemetryLap;
  rivalLap?: TelemetryLap;
  metric: Metric;
}) {
  const playerValue = metricValue(playerLap, metric);
  const rivalValue = metricValue(rivalLap, metric);
  const delta = playerValue != null && rivalValue != null ? playerValue - rivalValue : null;
  return (
    <td className="p-2">
      <div className="whitespace-nowrap">
        <span className="text-replay-player">{formatComparisonValue(playerValue, metric)}</span>
        <span className="text-muted-foreground"> / </span>
        <span className="text-replay-rival">{formatComparisonValue(rivalValue, metric)}</span>
      </div>
      {delta != null && (
        <div className="text-[9px] text-muted-foreground">
          Δ {formatComparisonDelta(delta, metric)}
        </div>
      )}
    </td>
  );
}

function CompoundBadge({
  compound,
  compact = false,
}: {
  compound?: string | null;
  compact?: boolean;
}) {
  if (!compound) return <span className="text-[10px] text-muted-foreground">—</span>;
  const color =
    COMPOUND_COLOR[compound] ??
    COMPOUND_COLOR[compound.charAt(0).toUpperCase() + compound.slice(1).toLowerCase()] ??
    "#64748b";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 font-bold ${compact ? "text-[9px]" : "text-[10px]"}`}
      style={{ backgroundColor: color, color: compoundText(compound) }}
      title={compound}
    >
      <i className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
      {compound}
    </span>
  );
}

function StatusBadge({ children }: { children: string }) {
  return (
    <span className="ml-1 inline-block rounded bg-muted px-1 py-0.5 align-middle text-[8px] uppercase text-muted-foreground">
      {children}
    </span>
  );
}

function teamColor(driver: ComparisonDriver) {
  return TEAM_COLORS[canonicalTeam(driver.team ?? "")] ?? "#38bdf8";
}

function paceColor(delta: number | null) {
  return delta == null ? "#64748b" : delta < 0 ? "#22c55e" : delta > 0 ? "#ef4444" : "#94a3b8";
}

function paceTextColor(delta: number | null) {
  return delta == null
    ? "text-muted-foreground"
    : delta < 0
      ? "text-emerald-400"
      : delta > 0
        ? "text-red-400"
        : "text-muted-foreground";
}

function paceDeltaLabel(delta: number | null) {
  if (delta == null) return "—";
  if (delta < 0) return `${formatComparisonDelta(delta, "lap_time")} · faster`;
  if (delta > 0) return `${formatComparisonDelta(delta, "lap_time")} · slower`;
  return "0.000 s · even";
}
