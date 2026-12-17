import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getActiveCareer } from "@/lib/career";
import {
  formatEngineeringTime,
  fuelCorrectedPace,
  theoreticalBestLap,
  tyreDegradation,
} from "@/lib/race-engineering";
import { raceEngineeringQuery } from "@/lib/race-engineering-queries";
import { supabase } from "@/lib/supabase";
import { saveTrackData } from "@/lib/track-cloud";
import { trackSlug, titleCaseTrack } from "@/lib/f1-shell";

type SetupForm = {
  frontWing: string;
  rearWing: string;
  onThrottleDiff: string;
  offThrottleDiff: string;
  frontCamber: string;
  rearCamber: string;
  frontToe: string;
  rearToe: string;
  brakeBias: string;
  frontLeftPressure: string;
  frontRightPressure: string;
  rearLeftPressure: string;
  rearRightPressure: string;
  personalBest: string;
  notes: string;
};

type SetupData = {
  frontWing: number | null;
  rearWing: number | null;
  onThrottleDiff: number | null;
  offThrottleDiff: number | null;
  frontCamber: number | null;
  rearCamber: number | null;
  frontToe: number | null;
  rearToe: number | null;
  brakeBias: number | null;
  tyrePressures: {
    frontLeft: number | null;
    frontRight: number | null;
    rearLeft: number | null;
    rearRight: number | null;
  };
  personalBest: string;
  notes: string;
};

const EMPTY_SETUP: SetupForm = {
  frontWing: "",
  rearWing: "",
  onThrottleDiff: "",
  offThrottleDiff: "",
  frontCamber: "",
  rearCamber: "",
  frontToe: "",
  rearToe: "",
  brakeBias: "",
  frontLeftPressure: "",
  frontRightPressure: "",
  rearLeftPressure: "",
  rearRightPressure: "",
  personalBest: "",
  notes: "",
};

const COMPOUND_COLORS = { Soft: "#ef4444", Medium: "#facc15", Hard: "#e5e7eb" } as const;

export function RaceEngineering({ season, track }: { season: number; track: string }) {
  const [owner, setOwner] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const career = getActiveCareer();
  const slug = trackSlug(track);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setAuthError(error.message);
        setOwner(data.session?.user.id ?? null);
        setAuthReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(error instanceof Error ? error.message : String(error));
        setAuthReady(true);
      });
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setOwner(session?.user.id ?? null);
      setAuthError(null);
      setAuthReady(true);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const telemetryQuery = useQuery({
    ...raceEngineeringQuery(season, track, career, owner ?? ""),
    enabled: authReady && Boolean(owner),
  });
  const sessions = telemetryQuery.data;
  const optimal = useMemo(() => theoreticalBestLap(sessions ?? []), [sessions]);
  const tyres = useMemo(() => tyreDegradation(sessions ?? []), [sessions]);
  const fuelRows = useMemo(() => fuelCorrectedPace(sessions ?? []), [sessions]);
  const telemetrySummary = useMemo(() => {
    const laps = (sessions ?? []).flatMap((session) => session.lap_history);
    return {
      lapRecords: laps.length,
      tyreReadings: laps.filter((lap) =>
        Object.values(lap.tyre_wear ?? {}).some(
          (wear) => typeof wear === "number" && Number.isFinite(wear),
        ),
      ).length,
      fuelReadings: laps.filter(
        (lap) => typeof lap.fuel_kg === "number" && Number.isFinite(lap.fuel_kg),
      ).length,
    };
  }, [sessions]);

  if (!authReady) return <p role="status">Loading your account…</p>;
  if (authError)
    return (
      <p role="alert" className="text-destructive">
        Could not check your account: {authError}
      </p>
    );
  if (!owner) return <p className="text-muted-foreground">Sign in to use race engineering.</p>;

  return (
    <section className="min-w-0 space-y-4 sm:space-y-6" aria-label="Race engineering">
      {telemetryQuery.isPending ? (
        <p role="status">Loading practice and qualifying telemetry…</p>
      ) : telemetryQuery.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-destructive">
          Practice and qualifying data could not load: {telemetryQuery.error.message}
          <Button variant="outline" onClick={() => telemetryQuery.refetch()}>
            <RefreshCw />
            Retry
          </Button>
        </div>
      ) : (
        <>
          <EngineeringOverview
            season={season}
            track={track}
            sessionCount={sessions?.length ?? 0}
            {...telemetrySummary}
          />
          <TheoreticalBest analysis={optimal} sessionCount={sessions?.length ?? 0} />
          <TyreAnalyzer analysis={tyres} />
          <FuelPace rows={fuelRows} />
        </>
      )}
      <SetupNotebook owner={owner} track={track} slug={slug} />
    </section>
  );
}

function EngineeringOverview({
  season,
  track,
  sessionCount,
  lapRecords,
  tyreReadings,
  fuelReadings,
}: {
  season: number;
  track: string;
  sessionCount: number;
  lapRecords: number;
  tyreReadings: number;
  fuelReadings: number;
}) {
  const stats = [
    { label: "Sessions", value: sessionCount, detail: "Practice & qualifying" },
    { label: "Lap records", value: lapRecords, detail: "Saved lap entries" },
    { label: "Tyre readings", value: tyreReadings, detail: "Laps with wear data" },
    { label: "Fuel readings", value: fuelReadings, detail: "Laps with fuel data" },
  ];

  return (
    <section className="overflow-hidden rounded-xl border border-primary/30 bg-gradient-to-br from-primary/15 via-card/70 to-card/40 p-3 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
            Weekend telemetry
          </p>
          <h2 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">
            {titleCaseTrack(track)}
          </h2>
        </div>
        <p className="rounded-full border border-border/70 bg-background/50 px-3 py-1 text-xs font-semibold text-muted-foreground">
          Season {season}
        </p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="min-w-0 rounded-lg border border-border/70 bg-background/55 p-3"
          >
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:text-xs">
              {stat.label}
            </p>
            <p className="mt-1 text-2xl font-black tabular-nums text-foreground sm:text-3xl">
              {stat.value.toLocaleString()}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground sm:text-xs">
              {stat.detail}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function TheoreticalBest({
  analysis,
  sessionCount,
}: {
  analysis: ReturnType<typeof theoreticalBestLap>;
  sessionCount: number;
}) {
  return (
    <section className="space-y-3 rounded-xl border border-border/80 bg-card/50 p-3 sm:p-5">
      <div>
        <h2 className="text-lg font-bold sm:text-xl">Theoretical best lap</h2>
        <p className="text-xs text-muted-foreground">
          Best valid S1, S2, and S3 across {sessionCount} practice and qualifying sessions.
        </p>
      </div>
      {!analysis.actualBest || analysis.potentialTime == null ? (
        <p className="text-sm text-muted-foreground">
          Not enough valid sector and lap-time data is saved for this track.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
            <MetricCard
              label="Potential"
              value={formatEngineeringTime(analysis.potentialTime)}
              detail="Best sector combination"
            />
            <MetricCard
              label="Actual best"
              value={formatEngineeringTime(analysis.actualBest.time)}
              detail={`${analysis.actualBest.session} · Lap ${analysis.actualBest.lap}`}
            />
            <MetricCard
              label="Time left on the table"
              value={`${analysis.timeLeft?.toFixed(3) ?? "—"} s`}
              detail="Actual best minus theoretical"
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {analysis.sectorGains.map((sector) => (
              <div
                key={sector.sector}
                className="rounded-lg border border-border/70 bg-background/40 p-3 text-sm"
              >
                <div className="font-semibold">{sector.sector.toUpperCase()}</div>
                <div className="mt-1 flex justify-between gap-2 text-muted-foreground">
                  <span>Actual {formatEngineeringTime(sector.actual)}</span>
                  <span>Best {formatEngineeringTime(sector.best)}</span>
                </div>
                <div className="mt-1 text-right font-mono text-xs text-primary">
                  {sector.timeSaved == null ? "—" : `${sector.timeSaved.toFixed(3)} s available`}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function TyreAnalyzer({ analysis }: { analysis: ReturnType<typeof tyreDegradation> }) {
  return (
    <section className="space-y-3 rounded-xl border border-border/80 bg-card/50 p-3 sm:p-5">
      <div>
        <h2 className="text-lg font-bold sm:text-xl">Tyre degradation & pit window</h2>
        <p className="text-xs text-muted-foreground">
          Lap time against average recorded tyre wear. The 80% marker is a wear-threshold heuristic,
          not a simulator-specific cliff model.
        </p>
      </div>
      {!analysis.points.length ? (
        <p className="text-sm text-muted-foreground">
          No valid lap times with a Soft, Medium, or Hard compound and recorded tyre wear.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Tyre compound legend">
            {(["Soft", "Medium", "Hard"] as const).map((compound) => (
              <span key={compound} className="inline-flex items-center gap-2 text-xs">
                <i
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: COMPOUND_COLORS[compound] }}
                  aria-hidden="true"
                />
                {compound}
              </span>
            ))}
          </div>
          <div className="h-56 min-w-0 sm:h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis
                  type="number"
                  dataKey="wear"
                  name="Tyre wear"
                  unit="%"
                  stroke="var(--muted-foreground)"
                  tick={{ fontSize: 11 }}
                />
                <YAxis
                  type="number"
                  dataKey="lapTime"
                  name="Lap time"
                  domain={["auto", "auto"]}
                  stroke="var(--muted-foreground)"
                  tick={{ fontSize: 10 }}
                  tickFormatter={(value) => formatEngineeringTime(Number(value))}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--popover)",
                    borderColor: "var(--border)",
                    color: "var(--foreground)",
                  }}
                  formatter={(value, name) =>
                    name === "Lap time"
                      ? formatEngineeringTime(Number(value))
                      : `${Number(value).toFixed(1)}%`
                  }
                  labelFormatter={(_label, payload) => {
                    const point = payload?.[0]?.payload;
                    return point
                      ? `${point.compound} · ${point.session} · Lap ${point.lap}`
                      : "Tyre data";
                  }}
                />
                {(["Soft", "Medium", "Hard"] as const).map((compound) => (
                  <Scatter
                    key={compound}
                    name={compound}
                    data={analysis.points.filter((point) => point.compound === compound)}
                    fill={COMPOUND_COLORS[compound]}
                  />
                ))}
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <p className="text-center text-xs text-muted-foreground">Average tyre wear (%)</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {analysis.compounds.map((compound) => (
              <article
                key={compound.compound}
                className="rounded-lg border border-border/70 bg-background/40 p-3"
              >
                <h3 className="font-semibold" style={{ color: COMPOUND_COLORS[compound.compound] }}>
                  {compound.compound}
                </h3>
                <p className="mt-1 text-sm">
                  Degradation:{" "}
                  <strong className="font-mono">
                    {compound.degradationSecondsPerLap == null
                      ? "—"
                      : `+${compound.degradationSecondsPerLap.toFixed(3)} s/lap`}
                  </strong>
                </p>
                {compound.latest ? (
                  <p className="text-xs text-muted-foreground">
                    Latest: {compound.latest.wear.toFixed(1)}% wear · {compound.latest.session} lap{" "}
                    {compound.latest.lap}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">No tyre wear readings</p>
                )}
                <p
                  className={`mt-1 text-xs ${compound.atWearThreshold ? "font-semibold text-amber-400" : "text-muted-foreground"}`}
                >
                  {compound.atWearThreshold
                    ? "80% wear threshold observed"
                    : compound.lapsToThreshold != null
                      ? `Estimated ${compound.lapsToThreshold} stint laps to 80% wear`
                      : "Pit window estimate unavailable"}
                </p>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function FuelPace({ rows }: { rows: ReturnType<typeof fuelCorrectedPace> }) {
  const chartRows = rows.map((row) => ({
    ...row,
    label: `${compactSessionName(row.session)} L${row.lap}`,
  }));
  return (
    <section className="space-y-3 rounded-xl border border-border/80 bg-card/50 p-3 sm:p-5">
      <div>
        <h2 className="text-lg font-bold sm:text-xl">Fuel-corrected true pace</h2>
        <p className="text-xs text-muted-foreground">
          Normalizes each session to its median recorded fuel load using an estimated 0.30 s per 10
          kg. This isolates fuel weight only; traffic, tyres, weather, and setup still affect lap
          time.
        </p>
      </div>
      {!chartRows.length ? (
        <p className="text-sm text-muted-foreground">
          No valid lap times with recorded fuel levels are available.
        </p>
      ) : (
        <div className="h-64 min-w-0 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartRows} margin={{ top: 12, right: 8, left: 0, bottom: 18 }}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis
                dataKey="label"
                interval="preserveStartEnd"
                minTickGap={48}
                angle={-40}
                textAnchor="end"
                tick={{ fontSize: 9 }}
                tickMargin={10}
                height={70}
                stroke="var(--muted-foreground)"
              />
              <YAxis
                domain={["auto", "auto"]}
                stroke="var(--muted-foreground)"
                tickFormatter={(value) => formatEngineeringTime(Number(value))}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--popover)",
                  borderColor: "var(--border)",
                  color: "var(--foreground)",
                }}
                labelFormatter={(_label, payload) => {
                  const row = payload?.[0]?.payload;
                  return row ? `${row.session} · Lap ${row.lap}` : String(_label);
                }}
                formatter={(value, name) => [
                  formatEngineeringTime(Number(value)),
                  name === "correctedTime" ? "Fuel-corrected" : "Raw",
                ]}
              />
              <Line
                dataKey="rawTime"
                name="Raw"
                stroke="#94a3b8"
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="correctedTime"
                name="Fuel-corrected"
                stroke="#38bdf8"
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function compactSessionName(session: string) {
  return session
    .replace(/sprint\s+qualifying/i, "SQ")
    .replace(/practice/i, "FP")
    .replace(/qualifying/i, "Q")
    .replace(/\s+/g, "");
}

function SetupNotebook({ owner, track, slug }: { owner: string; track: string; slug: string }) {
  const [form, setForm] = useState(EMPTY_SETUP);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from("user_track_data")
          .select("data")
          .eq("user_id", owner)
          .eq("kind", "setup")
          .eq("track_slug", slug)
          .maybeSingle();
        if (!active) return;
        if (error) {
          setLoadError(error.message);
        } else {
          setForm(formFromData(data?.data));
        }
        setLoading(false);
      } catch (error: unknown) {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : String(error));
        setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [owner, slug, retry]);

  function update(key: keyof SetupForm, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setSaveStatus("idle");
    setSaveError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaveStatus("saving");
    setSaveError(null);
    try {
      const saved = await saveTrackData("setup", slug, setupData(form));
      if (!saved) throw new Error("Sign in again before saving this setup.");
      setSaveStatus("saved");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
      setSaveStatus("idle");
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border/80 bg-card/50 p-3 sm:p-5">
      <div className="space-y-3">
        <h2 className="text-lg font-bold sm:text-xl">Car setup notebook</h2>
        <p className="text-xs text-muted-foreground">
          Owner-saved for {titleCaseTrack(track)} across seasons and devices.
        </p>
      </div>
      {loading ? (
        <p role="status">Loading saved setup…</p>
      ) : loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-destructive">
          Saved setup could not load: {loadError}
          <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>
            <RefreshCw />
            Retry
          </Button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={save}>
          <div className="space-y-3">
            <fieldset className="min-w-0 space-y-3 rounded-lg border border-border/70 bg-background/30 p-3 sm:p-4">
              <legend className="px-1 text-sm font-semibold">Aerodynamics & differential</legend>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <SetupNumber
                  label="Front wing"
                  value={form.frontWing}
                  onChange={(v) => update("frontWing", v)}
                />
                <SetupNumber
                  label="Rear wing"
                  value={form.rearWing}
                  onChange={(v) => update("rearWing", v)}
                />
                <SetupNumber
                  label="On-throttle diff (%)"
                  value={form.onThrottleDiff}
                  onChange={(v) => update("onThrottleDiff", v)}
                />
                <SetupNumber
                  label="Off-throttle diff (%)"
                  value={form.offThrottleDiff}
                  onChange={(v) => update("offThrottleDiff", v)}
                />
              </div>
            </fieldset>
            <fieldset className="min-w-0 space-y-3 rounded-lg border border-border/70 bg-background/30 p-3 sm:p-4">
              <legend className="px-1 text-sm font-semibold">
                Suspension geometry & brake bias
              </legend>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <SetupNumber
                  label="Front camber (°)"
                  step="0.1"
                  value={form.frontCamber}
                  onChange={(v) => update("frontCamber", v)}
                />
                <SetupNumber
                  label="Rear camber (°)"
                  step="0.1"
                  value={form.rearCamber}
                  onChange={(v) => update("rearCamber", v)}
                />
                <SetupNumber
                  label="Front toe (°)"
                  step="0.01"
                  value={form.frontToe}
                  onChange={(v) => update("frontToe", v)}
                />
                <SetupNumber
                  label="Rear toe (°)"
                  step="0.01"
                  value={form.rearToe}
                  onChange={(v) => update("rearToe", v)}
                />
                <SetupNumber
                  label="Brake bias (%)"
                  step="0.1"
                  value={form.brakeBias}
                  onChange={(v) => update("brakeBias", v)}
                />
              </div>
            </fieldset>
            <fieldset className="min-w-0 space-y-3 rounded-lg border border-border/70 bg-background/30 p-3 sm:p-4">
              <legend className="px-1 text-sm font-semibold">Tyre pressures (PSI)</legend>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <SetupNumber
                  label="Front left"
                  step="0.1"
                  value={form.frontLeftPressure}
                  onChange={(v) => update("frontLeftPressure", v)}
                />
                <SetupNumber
                  label="Front right"
                  step="0.1"
                  value={form.frontRightPressure}
                  onChange={(v) => update("frontRightPressure", v)}
                />
                <SetupNumber
                  label="Rear left"
                  step="0.1"
                  value={form.rearLeftPressure}
                  onChange={(v) => update("rearLeftPressure", v)}
                />
                <SetupNumber
                  label="Rear right"
                  step="0.1"
                  value={form.rearRightPressure}
                  onChange={(v) => update("rearRightPressure", v)}
                />
              </div>
            </fieldset>
          </div>
          <fieldset className="min-w-0 space-y-3 rounded-lg border border-border/70 bg-background/30 p-3 sm:p-4">
            <legend className="px-1 text-sm font-semibold">Personal best & notes</legend>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="min-w-0 text-xs text-muted-foreground">
                Personal best lap
                <input
                  value={form.personalBest}
                  onChange={(event) => update("personalBest", event.target.value)}
                  placeholder="1:23.456"
                  className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm"
                />
              </label>
              <label className="min-w-0 text-xs text-muted-foreground">
                Setup notes
                <textarea
                  value={form.notes}
                  onChange={(event) => update("notes", event.target.value)}
                  rows={3}
                  className="mt-1 min-h-24 w-full rounded-md border border-input bg-background p-3 text-base text-foreground sm:text-sm"
                />
              </label>
            </div>
          </fieldset>
          {saveError && (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
            <Button
              type="submit"
              disabled={saveStatus === "saving"}
              className="min-h-11 w-full sm:w-auto"
            >
              {saveStatus === "saving" ? "Saving…" : "Save setup"}
            </Button>
            {saveStatus === "saved" && (
              <span role="status" className="text-sm text-emerald-400">
                Saved and verified ✓
              </span>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

function SetupNumber({
  label,
  value,
  step = "1",
  onChange,
}: {
  label: string;
  value: string;
  step?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="min-w-0 text-xs text-muted-foreground">
      {label}
      <input
        type="number"
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm"
      />
    </label>
  );
}

function formFromData(value: unknown): SetupForm {
  const data = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const pressures =
    data.tyrePressures && typeof data.tyrePressures === "object"
      ? (data.tyrePressures as Record<string, unknown>)
      : {};
  const text = (input: unknown) => (typeof input === "string" ? input : "");
  const number = (input: unknown) =>
    typeof input === "number" && Number.isFinite(input) ? String(input) : "";

  return {
    frontWing: number(data.frontWing),
    rearWing: number(data.rearWing),
    onThrottleDiff: number(data.onThrottleDiff),
    offThrottleDiff: number(data.offThrottleDiff),
    frontCamber: number(data.frontCamber),
    rearCamber: number(data.rearCamber),
    frontToe: number(data.frontToe),
    rearToe: number(data.rearToe),
    brakeBias: number(data.brakeBias),
    frontLeftPressure: number(pressures.frontLeft),
    frontRightPressure: number(pressures.frontRight),
    rearLeftPressure: number(pressures.rearLeft),
    rearRightPressure: number(pressures.rearRight),
    personalBest: text(data.personalBest),
    notes: text(data.notes),
  };
}

function setupData(form: SetupForm): SetupData {
  const number = (value: string) => {
    if (!value.trim()) return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error("Setup values must be finite numbers.");
    return parsed;
  };
  return {
    frontWing: number(form.frontWing),
    rearWing: number(form.rearWing),
    onThrottleDiff: number(form.onThrottleDiff),
    offThrottleDiff: number(form.offThrottleDiff),
    frontCamber: number(form.frontCamber),
    rearCamber: number(form.rearCamber),
    frontToe: number(form.frontToe),
    rearToe: number(form.rearToe),
    brakeBias: number(form.brakeBias),
    tyrePressures: {
      frontLeft: number(form.frontLeftPressure),
      frontRight: number(form.frontRightPressure),
      rearLeft: number(form.rearLeftPressure),
      rearRight: number(form.rearRightPressure),
    },
    personalBest: form.personalBest,
    notes: form.notes,
  };
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border/70 bg-background/55 p-3 sm:p-4">
      <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 break-words text-lg font-black tabular-nums sm:text-xl">{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">{detail}</div>
    </div>
  );
}
