import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { SUPABASE_URL, SUPABASE_ANON_KEY, titleCaseTrack, currentAccessToken } from "@/lib/f1-shell";
import { getActiveCareer } from "@/lib/career";
import { filterSeasonTeamGroupsForCareer, matchingIdentity, seasonTeamGroups } from "@/lib/season-teams";
import { driverMatches } from "@/lib/driver-identity";

import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";

export const Route = createFileRoute("/season/$season/teammate")({
  head: ({ params }) => {
    const title = `Season ${params.season} Teammate H2H · F1 Telemetry`;
    const description = `Compare teammates' race and qualifying results throughout Season ${params.season}.`;
    return { meta: [{ title }, { name: "description", content: description }, { property: "og:title", content: title }, { property: "og:description", content: description }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] };
  },
  component: TeammatePage,
});

type FullSession = {
  id: string;
  season: number;
  driver_name?: string;
  track_name: string;
  category: string;
  starting_pos?: number | null;
  finishing_pos?: number | null;
  results?: { name: string; position: any; best_lap?: string; team?: string }[];
  session_date?: string;
  race_story?: { player_name?: string; player_team?: string; classification?: { name: string; team?: string }[]; starting_grid?: { name: string; team?: string }[] };
};
type Team = { driver_name: string; team: string };

async function sbFetch<T>(path: string): Promise<T> {
  const token = await currentAccessToken();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
    },
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
  return res.json();
}

const RACE_POINTS = [0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const SPRINT_POINTS = [0, 8, 7, 6, 5, 4, 3, 2, 1];

function TeammatePage() {
  const { season } = Route.useParams();
  const seasonN = Number(season);
  const career = getActiveCareer();
  const [sessions, setSessions] = useState<FullSession[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [selectedTeams, setSelectedTeams] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const careerFilter = career ? `&career_slot=eq.${encodeURIComponent(career)}` : "";
    Promise.all([
      sbFetch<FullSession[]>(
        `telemetry_sessions?select=id,season,driver_name,track_name,category,starting_pos,finishing_pos,results,race_story,session_date&season=eq.${seasonN}${careerFilter}&order=session_date.asc`,
      ),
      sbFetch<Team[]>(`driver_teams?select=driver_name,team&season=eq.${seasonN}`),
    ])
      .then(([s, t]) => {
        if (cancelled) return;
        setSessions(s || []);
        setTeams(t || []);
      })
      .catch((e) => !cancelled && setErr(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [seasonN, career]);

  const teamGroups = useMemo(
    () => filterSeasonTeamGroupsForCareer(seasonTeamGroups(sessions, teams), career),
    [sessions, teams, career],
  );

  const toggleTeam = (team: string) => {
    setSelectedTeams((selected) => {
      const next = new Set(selected);
      if (next.has(team)) next.delete(team);
      else next.add(team);
      return next;
    });
  };
  const showAllTeams = () => setSelectedTeams(new Set(teamGroups.map(({ team }) => team)));
  const clearTeams = () => setSelectedTeams(new Set());

  return (
    <>
      <ShellHeader crumbs={[{ label: `Season ${season}`, to: "/" }, { label: "Teammate H2H" }]} />
      <ShellPage>
        <h1 className="mb-2 text-2xl font-black">🤝 Teammate Head-to-Head</h1>
        <p className="mb-5 text-sm text-white/60">
          Compare uploaded teammate results across the season. Team assignments come from telemetry, with saved assignments used only when team data is missing.
        </p>

        {loading && <div className="text-white/50">Loading season data…</div>}
        {err && <div className="text-red-400">Failed to load: {err}</div>}

        {!loading && !err && teamGroups.length === 0 && (
          <div className="rounded-lg border border-dashed border-white/15 p-8 text-center text-white/60">
            No teammate pairs found in the uploaded results for season {season}.
          </div>
        )}

        {!loading && !err && teamGroups.length > 0 && (
          <>
            <section aria-label="Choose teams to compare" className="mb-5 rounded-lg border border-white/10 bg-[#111114] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-white">Choose teams</h2>
                  <p className="mt-1 text-xs text-white/45">Select one or more teams to show their head-to-head.</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={showAllTeams} className="rounded-md border border-white/15 px-3 py-1.5 text-xs font-semibold text-white/75 hover:border-white/30 hover:text-white">Show all</button>
                  <button type="button" onClick={clearTeams} className="rounded-md border border-white/15 px-3 py-1.5 text-xs font-semibold text-white/75 hover:border-white/30 hover:text-white">Clear</button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Teams">
                {teamGroups.map(({ team, drivers }) => {
                  const selected = selectedTeams.has(team);
                  return (
                    <button
                      key={team}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleTeam(team)}
                      className={`flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold transition ${
                        selected
                          ? "border-red-400/60 bg-red-500/15 text-white"
                          : "border-white/10 bg-white/[0.03] text-white/60 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      <span aria-hidden className={`flex size-4 items-center justify-center rounded-full border text-[10px] ${selected ? "border-red-300 bg-red-400 text-black" : "border-white/25"}`}>{selected ? "✓" : ""}</span>
                      <span>{team}</span>
                      <span className="text-[10px] text-white/40">{drivers.map((name) => name.split(" ").pop()).join(" · ")}</span>
                    </button>
                  );
                })}
              </div>
            </section>
            {selectedTeams.size > 0 ? (
              <div className="grid items-start gap-4 xl:grid-cols-2">
                {teamGroups
                  .filter(({ team }) => selectedTeams.has(team))
                  .map(({ team, drivers }) => (
                    <TeamH2H key={team} team={team} drivers={drivers} sessions={sessions} />
                  ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-white/15 p-6 text-center text-sm text-white/50">
                Select a team above to view its head-to-head.
              </div>
            )}
          </>
        )}

        <div className="mt-6">
          <Link to="/" className="text-sm text-red-400 hover:underline">← Back to season</Link>
        </div>
      </ShellPage>
    </>
  );
}

function TeamH2H({
  team,
  drivers,
  sessions,
}: {
  team: string;
  drivers: [string, string];
  sessions: FullSession[];
}) {
  const [a, b] = drivers;
  const rows = useMemo(() => {
    const perWeekend: Record<string, {
      track: string;
      raceA?: number | null; raceB?: number | null;
      qA?: number | null; qB?: number | null;
      sqA?: number | null; sqB?: number | null;
      sA?: number | null; sB?: number | null;
    }> = {};
    const findPos = (s: FullSession, name: string): number | null => {
      const results = s.results || [];
      const matched = matchingIdentity(name, results.map((x) => x.name));
      const r = results.find((x) => String(x.name || "").toUpperCase().trim() === matched);
      if (!r) return null;
      const n = parseInt(String(r.position));
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    sessions.forEach((s) => {
      const track = s.track_name || "?";
      perWeekend[track] = perWeekend[track] || { track };
      const w = perWeekend[track];
      const pa = findPos(s, a);
      const pb = findPos(s, b);
      const cat = (s.category || "").toLowerCase();
      const uploader = String(s.driver_name || "").toUpperCase().trim();
      if (cat === "race") {
        w.raceA = pa; w.raceB = pb;
        // Grid position doubles as quali result — fall back if quali missing
        if (driverMatches(uploader, a) && s.starting_pos != null && w.qA == null) w.qA = Number(s.starting_pos);
        if (driverMatches(uploader, b) && s.starting_pos != null && w.qB == null) w.qB = Number(s.starting_pos);
      } else if (cat === "sprint") {
        w.sA = pa; w.sB = pb;
        if (driverMatches(uploader, a) && s.starting_pos != null && w.sqA == null) w.sqA = Number(s.starting_pos);
        if (driverMatches(uploader, b) && s.starting_pos != null && w.sqB == null) w.sqB = Number(s.starting_pos);
      } else if (cat === "sprint shootout" || cat === "sprint qualifying") {
        if (pa != null) w.sqA = pa;
        if (pb != null) w.sqB = pb;
      } else if (cat.includes("quali")) {
        if (pa != null) w.qA = pa;
        if (pb != null) w.qB = pb;
      }
    });
    return Object.values(perWeekend);
  }, [sessions, a, b]);

  const totals = useMemo(() => {
    let raceA = 0, raceB = 0, qA = 0, qB = 0, sqA = 0, sqB = 0, sA = 0, sB = 0, ptsA = 0, ptsB = 0;
    rows.forEach((r) => {
      if (r.raceA && r.raceB) {
        if (r.raceA < r.raceB) raceA++; else if (r.raceA > r.raceB) raceB++;
        ptsA += RACE_POINTS[r.raceA] || 0;
        ptsB += RACE_POINTS[r.raceB] || 0;
      }
      if (r.qA && r.qB) {
        if (r.qA < r.qB) qA++; else if (r.qA > r.qB) qB++;
      }
      if (r.sqA && r.sqB) {
        if (r.sqA < r.sqB) sqA++; else if (r.sqA > r.sqB) sqB++;
      }
      if (r.sA && r.sB) {
        if (r.sA < r.sB) sA++; else if (r.sA > r.sB) sB++;
        ptsA += SPRINT_POINTS[r.sA] || 0;
        ptsB += SPRINT_POINTS[r.sB] || 0;
      }
    });
    return { raceA, raceB, qA, qB, sqA, sqB, sA, sB, ptsA, ptsB };
  }, [rows]);

  const relevantRows = rows.filter(
    (r) => r.raceA || r.raceB || r.qA || r.qB || r.sqA || r.sqB || r.sA || r.sB,
  );
  const aLeads = totals.ptsA >= totals.ptsB;

  return (
    <div className="min-w-0 rounded-lg border border-white/10 bg-[#111114] p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-widest text-white/75">{team}</h2>
        <div className="text-xs text-white/45">{relevantRows.length} weekend{relevantRows.length === 1 ? "" : "s"}</div>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <DriverBlock name={a} pts={totals.ptsA} good={aLeads} />
        <DriverBlock name={b} pts={totals.ptsB} good={!aLeads} />
      </div>
      <p className="mb-2 text-[10px] uppercase tracking-wider text-white/40">Head-to-head wins · left driver vs right driver</p>
      <div className="mb-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
        <H2HStat label="Qualifying" a={totals.qA} b={totals.qB} />
        <H2HStat label="Sprint quali" a={totals.sqA} b={totals.sqB} />
        <H2HStat label="Race" a={totals.raceA} b={totals.raceB} />
        <H2HStat label="Sprint" a={totals.sA} b={totals.sB} />
      </div>
      {relevantRows.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-white/10">
          <table className="w-full min-w-[380px] text-xs">
            <thead className="bg-white/5 text-[10px] uppercase tracking-widest text-white/50">
              <tr>
                <th className="p-1.5 text-left">Track</th>
                <th className="p-1.5">Q</th>
                <th className="p-1.5">SQ</th>
                <th className="p-1.5">R</th>
                <th className="p-1.5">S</th>
              </tr>
            </thead>
            <tbody>
              {relevantRows.map((r) => (
                <tr key={r.track} className="border-t border-white/5">
                  <td className="p-1.5 font-semibold">{titleCaseTrack(r.track)}</td>
                  <PairCell x={r.qA} y={r.qB} />
                  <PairCell x={r.sqA} y={r.sqB} />
                  <PairCell x={r.raceA} y={r.raceB} />
                  <PairCell x={r.sA} y={r.sB} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function DriverBlock({ name, pts, good }: { name: string; pts: number; good?: boolean }) {
  return (
    <div className={"min-w-0 rounded-md border p-3 " + (good ? "border-emerald-500/25 bg-emerald-500/[0.035]" : "border-white/[0.08] bg-white/[0.02]")}>
      <div className="truncate text-sm font-bold">{name}</div>
      <div className={"mt-1 text-xs font-semibold " + (good ? "text-emerald-400" : "text-white/60")}>{pts} points</div>
    </div>
  );
}

function H2HStat({ label, a, b }: { label: string; a: number; b: number }) {
  return (
    <div className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-white/45">{label}</div>
      <div className="mt-1 font-mono text-sm font-semibold text-white">{a}–{b}</div>
    </div>
  );
}

function PairCell({ x, y }: { x?: number | null; y?: number | null }) {
  if (!x && !y) return <td className="p-1.5 text-center text-white/30">—</td>;
  const xBetter = x && y && x < y;
  const yBetter = x && y && y < x;
  return (
    <td className="p-1.5 text-center font-mono">
      <span className={xBetter ? "text-emerald-400" : yBetter ? "text-red-400" : "text-white/70"}>{x ? `P${x}` : "—"}</span>
      <span className="mx-1 text-white/30">vs</span>
      <span className={yBetter ? "text-emerald-400" : xBetter ? "text-red-400" : "text-white/70"}>{y ? `P${y}` : "—"}</span>
    </td>
  );
}
