import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { driverMatches } from "@/lib/driver-identity";
import { canonicalTeam } from "@/lib/driver-identity";
import { teamAccent } from "@/lib/team-accent";
import { adaptNativeLaps } from "@/lib/native-lap-telemetry";
import { formatTelemetryTime, lapSeconds, qualifyingSessions, selectTelemetrySession, sessionLaps, sessionResults } from "@/lib/native-session-view";
import { useWeekendTelemetry } from "./WeekendTelemetryContext";
import { TelemetrySessionPicker } from "./TelemetrySessionPicker";

type Props = { season: number; track: string; cat?: string; view: string };

export function NativeSessionData({ cat, view }: Props) {
  const { weekendSessions, loading, error } = useWeekendTelemetry();
  const [gapMode, setGapMode] = useState<"leader" | "next">("leader");
  const [sectors, setSectors] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [raceDistance, setRaceDistance] = useState<25 | 50 | 100>(100);
  const session = useMemo(() => selectTelemetrySession(weekendSessions, view === "practice" ? "Practice" : cat, selectedId), [weekendSessions, cat, selectedId, view]);
  const segments = useMemo(() => qualifyingSessions(weekendSessions, cat), [weekendSessions, cat]);
  const laps = useMemo(() => adaptNativeLaps(sessionLaps(session)), [session]);
  const picker = <TelemetrySessionPicker sessions={weekendSessions} selected={session} onSelect={setSelectedId} />;
  if (loading && !weekendSessions.length) return <div className="py-10 text-center text-sm text-muted-foreground">Loading session data…</div>;
  if (error && !weekendSessions.length) return picker;

  if (view === "quali-results") return <div className="space-y-4">
    <div className="flex flex-wrap justify-end gap-2">
      <div className="flex gap-1" role="group" aria-label="Qualifying gap reference">
        <Button size="sm" variant={gapMode === "leader" ? "secondary" : "ghost"} onClick={() => setGapMode("leader")}>Gap to leader</Button>
        <Button size="sm" variant={gapMode === "next" ? "secondary" : "ghost"} onClick={() => setGapMode("next")}>Gap to next</Button>
      </div>
      <Button size="sm" variant={sectors ? "secondary" : "outline"} aria-pressed={sectors} onClick={() => setSectors((value) => !value)}>Sector times</Button>
    </div>
    {!segments.length && <p className="py-8 text-center text-muted-foreground">No qualifying sessions uploaded for this weekend.</p>}
    <div className="quali-segments">
      {segments.map((segment) => {
        const results = sessionResults(segment);
        const times = results.map((entry: any) => lapSeconds(entry.best_lap));
        const rank = Number(segment.session_type?.match(/[123]/)?.[0] ?? 0);
        return <section key={segment.id} className="min-w-0">
          <h2 className="telemetry-section-heading">{segment.session_type || segment.category}<span>{results.length} drivers</span></h2>
          <div className="telemetry-table-wrap">
            <table className="telemetry-table quali-table">
              <thead><tr><th className="w-9">Pos</th><th>Driver</th><th className="w-24 text-right">Best lap</th><th className="w-20 text-right">Gap</th></tr></thead>
              <tbody>{results.map((entry: any, index: number) => {
                const time = times[index];
                const reference = gapMode === "leader" ? times[0] : times[index - 1];
                const gap = time != null && reference != null && index > 0 ? `+${Math.max(0, time - reference).toFixed(3)}` : "—";
                const player = entry.is_player === true || driverMatches(entry.name, segment.driver_name || "");
                const eliminated = rank === 1 ? Number(entry.position) > 16 : rank === 2 && Number(entry.position) > 10;
                return <tr key={`${entry.name}-${index}`} className={player ? "telemetry-player-row" : eliminated ? "telemetry-eliminated-row" : ""}>
                  <td className="font-bold">{entry.position ?? "—"}</td>
                  <td className="min-w-0"><div className="telemetry-driver" style={{ borderLeftColor: teamAccent(entry.team) }}><strong className="block break-words">{entry.name}</strong><span className="block truncate text-[10px] text-muted-foreground">{canonicalTeam(entry.team) || "Unassigned"}</span>{sectors && <span className="mt-1 block text-[10px] font-mono text-muted-foreground">{[entry.s1 ?? entry.sector1, entry.s2 ?? entry.sector2, entry.s3 ?? entry.sector3].map((value) => value ?? "—").join(" / ")}</span>}</div></td>
                  <td className="text-right font-mono tabular-nums">{formatTelemetryTime(time ?? null)}{(entry.tyre || entry.compound) && <TyreBadge compound={entry.tyre || entry.compound} />}</td>
                  <td className="text-right font-mono tabular-nums text-incident-warning">{gap}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>;
      })}
    </div>
  </div>;

  if (!session) return <>{picker}<p className="py-8 text-center text-muted-foreground">No matching saved session.</p></>;
  if (view === "practice") {
    const times = laps.flatMap((lap) => lap.lapTime == null ? [] : [lap.lapTime]);
    const mean = times.length ? times.reduce((sum, value) => sum + value, 0) / times.length : null;
    const variance = mean == null ? null : times.reduce((sum, value) => sum + (value - mean) ** 2, 0) / times.length;
    const consistency = variance == null ? null : Math.max(0, 100 - Math.sqrt(variance) * 4);
    return <div className="space-y-4">{picker}<div className="flex flex-wrap gap-2">{([25, 50, 100] as const).map((distance) => <Button key={distance} variant={raceDistance === distance ? "secondary" : "outline"} onClick={() => setRaceDistance(distance)}>{distance}% race distance</Button>)}</div><div className="flex flex-wrap gap-6 border-y border-border py-4"><div>Preset <strong>{raceDistance}%</strong></div><div>Consistency <strong>{consistency == null ? "—" : `${consistency.toFixed(1)}%`}</strong></div><div>Stints <strong>{session.stints?.length ?? "—"}</strong></div></div><LapTable laps={laps} raw={sessionLaps(session)} /></div>;
  }
  return <div className="space-y-4">{picker}<LapTable laps={laps} raw={sessionLaps(session)} /></div>;
}

function LapTable({ laps, raw }: { laps: ReturnType<typeof adaptNativeLaps>; raw: any[] }) {
  const best = Math.min(...laps.flatMap((lap) => lap.lapTime != null && lap.lapTime > 0 ? [lap.lapTime] : []));
  if (!laps.length) return <p className="py-8 text-center text-muted-foreground">This session contains results only; no per-lap measurements were saved.</p>;
  return <div className="telemetry-table-wrap"><table className="telemetry-table min-w-[650px]"><thead><tr>{["Lap", "Lap time", "S1", "S2", "S3", "Tyre", "Wear", "Fuel", "ERS deployed"].map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{laps.map((lap) => {
    const source = raw.find((row: any) => Number(row.lap ?? row["lap-number"]) === lap.lap);
    const wear = [lap.fl, lap.fr, lap.rl, lap.rr];
    const average = wear.every((value) => value != null) ? wear.reduce<number>((sum, value) => sum + (value ?? 0), 0) / 4 : null;
    return <tr key={lap.lap} className={lap.pitStatus > 0 ? "telemetry-pit-row" : ""}><td className="font-bold">{lap.lap}{lap.pitStatus > 0 && <span className="ml-2 text-[9px] text-telemetry-blue">PIT</span>}{lap.scStatus > 0 && <span className="ml-2 text-[9px] text-incident-warning">{lap.scStatus === 2 ? "VSC" : "SC"}</span>}</td><td className={`font-mono ${lap.lapTime === best ? "text-telemetry-violet font-bold" : ""}`}>{formatTelemetryTime(lap.lapTime)}</td>{[lap.s1, lap.s2, lap.s3].map((value, index) => <td key={index} className="font-mono text-muted-foreground">{value?.toFixed(3) ?? "—"}</td>)}<td><TyreBadge compound={source?.current_tyre_compound ?? source?.tyre ?? source?.compound} /></td><td className={average != null && average >= 80 ? "text-destructive" : average != null && average >= 60 ? "text-telemetry-orange" : "text-muted-foreground"}>{average?.toFixed(1) ?? "—"}{average == null ? "" : "%"}</td><td className="font-mono">{lap.fuel?.toFixed(2) ?? "—"}</td><td className="font-mono">{lap.ersDeploy == null ? "—" : `${lap.ersDeploy.toFixed(2)} MJ`}</td></tr>;
  })}</tbody></table></div>;
}

function TyreBadge({ compound }: { compound: unknown }) {
  const numeric = Number(compound);
  const name = (numeric >= 16 && numeric <= 20 ? ["Soft", "Medium", "Hard", "Intermediate", "Wet"][numeric - 16] : String(compound ?? "")) || "—";
  const key = /soft/i.test(name) ? "soft" : /medium/i.test(name) ? "medium" : /hard/i.test(name) ? "hard" : /inter/i.test(name) ? "intermediate" : /wet/i.test(name) ? "wet" : "unknown";
  return <span className={`tyre-badge tyre-${key}`} title={name}>{name === "—" ? name : name.slice(0, 1)}</span>;
}
