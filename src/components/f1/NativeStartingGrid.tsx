import { useEffect, useMemo, useState } from "react";
import { fetchSessions, trackSlug, type Session } from "@/lib/f1-shell";
import { canonicalTeam } from "@/lib/driver-identity";

type Props = { season: number; track: string; cat?: string };

export function NativeStartingGrid({ season, track, cat }: Props) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    fetchSessions(season).then((rows) => { if (!cancelled) setSessions(rows); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [season]);

  const rows = useMemo(() => {
    const weekend = sessions.filter((row) => trackSlug(row.track_name) === track);
    const race = weekend.find((row) => row.race_story?.starting_grid?.length);
    if (race) {
      const quali = weekend.find((row) => row.category === "Qualifying" || row.category === "Sprint Shootout");
      const qualiResults = Array.isArray(quali?.results) ? quali.results : [];
      const qualiPositions = new Map(qualiResults.map((entry: any) => [String(entry.name).toUpperCase(), Number(entry.position)]));
      return [...race.race_story.starting_grid].sort((a: any, b: any) => Number(a.position) - Number(b.position)).map((entry: any) => {
        const name = String(entry.name || "").toUpperCase();
        const qualifyingPosition = qualiPositions.get(name);
        const penalty = qualifyingPosition != null && [...qualiPositions.entries()].some(([otherName, otherQuali]) => otherQuali > qualifyingPosition && weekendGridPosition(race.race_story.starting_grid, otherName) < Number(entry.position));
        return { ...entry, name, team: canonicalTeam(entry.team), penalty };
      });
    }

    const targetCategory = cat === "Sprint" ? "Sprint Shootout" : "Qualifying";
    const qualiSessions = weekend.filter((row) => row.category === targetCategory && Array.isArray(row.results) && row.results.length);
    const rank = (row: Session) => /3/.test(row.session_type || "") ? 3 : /2/.test(row.session_type || "") ? 2 : 1;
    const ordered = [...qualiSessions].sort((a, b) => rank(b) - rank(a));
    const taken = new Set<string>();
    const grid = new Map<number, any>();
    ordered.forEach((quali) => {
      [...(quali.results || [])].sort((a: any, b: any) => Number(a.position) - Number(b.position)).forEach((entry: any) => {
        const name = String(entry.name || "").toUpperCase();
        const position = Number(entry.position);
        if (!name || !position || taken.has(name) || grid.has(position)) return;
        taken.add(name);
        grid.set(position, { position, name, team: canonicalTeam(entry.team), time: entry.best_lap || "", source: quali.session_type || quali.category });
      });
    });
    return [...grid.values()].sort((a, b) => a.position - b.position);
  }, [sessions, track, cat]);

  if (loading) return <div className="py-10 text-center text-sm text-muted-foreground">Loading starting grid...</div>;
  if (!rows.length) return <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">No starting grid available. Upload qualifying, sprint shootout or a race with lap-zero position data.</div>;

  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-[linear-gradient(180deg,rgba(255,255,255,.025),transparent)] p-3 sm:p-5">
      <div className="mb-3 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
        <span>Grid formation</span>
        <span>{rows.length} cars</span>
      </div>
      <div className="relative mx-auto max-w-xl space-y-2">
        {Array.from({ length: Math.ceil(rows.length / 2) }).map((_, rowIndex) => {
          const left = rows.find((entry: any) => entry.position === rowIndex * 2 + 1);
          const right = rows.find((entry: any) => entry.position === rowIndex * 2 + 2);
          return (
            <div key={rowIndex} className="grid grid-cols-2 items-end gap-2 sm:gap-5" style={{ paddingLeft: rowIndex % 2 ? 10 : 0, paddingRight: rowIndex % 2 ? 0 : 10 }}>
              {left ? (
                <GridDriver entry={left} side="left" />
              ) : <div />}
              {right ? (
                <GridDriver entry={right} side="right" />
              ) : <div />}
            </div>
          );
        })}
        <div className="mt-4 h-2 rounded-full border-y border-white/30 bg-[repeating-linear-gradient(90deg,rgba(255,255,255,.85)_0_8px,rgba(255,255,255,.15)_8px_16px)] shadow-[0_0_18px_rgba(255,255,255,.12)]" />
        <div className="mt-1 text-center text-[9px] font-bold uppercase tracking-[0.3em] text-muted-foreground">Start / Finish</div>
      </div>
    </div>
  );
}

function GridDriver({ entry, side }: { entry: any; side: "left" | "right" }) {
  return (
    <div className={`relative min-h-16 rounded-lg border px-2.5 py-2 shadow-[0_8px_18px_-12px_rgba(0,0,0,.9)] ${side === "left" ? "mr-1" : "ml-1"}`}>
      <div className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-primary" />
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-black sm:text-sm">
            P{entry.position} · {entry.name}
          </div>
          <div className="truncate text-[10px] uppercase text-muted-foreground">{entry.team || "Unassigned"}</div>
        </div>
        {entry.penalty && <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[8px] font-bold text-amber-300">PEN</span>}
      </div>
      {entry.time && <div className="mt-1 text-right font-mono text-[9px] text-muted-foreground">{entry.time}</div>}
    </div>
  );
}

function weekendGridPosition(grid: any[], name: string) {
  return grid.find((entry: any) => String(entry.name).toUpperCase() === name)?.position ?? 99;
}
