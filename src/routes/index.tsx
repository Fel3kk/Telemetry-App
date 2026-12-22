import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Share2, Sparkles, Timer, Trophy, Upload } from "lucide-react";
import {
  fetchSessions,
  fetchDashboardSessions,
  loadCachedDashboardSessions,
  dashboardCacheIsFresh,
  getSavedSeason,
  setSavedSeason,
  groupByTrack,
  trackFlag,
  trackMapUrl,
  trackMapFallbackUrl,
  trackSlug,
  titleCaseTrack,
  badgesFor,
  racePosition,
  isRaceResultSession,
  roundOrder,
  type Session,
} from "@/lib/f1-shell";
import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";
import { NativeTelemetryUpload } from "@/components/f1/NativeTelemetryUpload";
import { shareSeasonStats } from "@/lib/share-stats";
import { seasonSummary } from "@/lib/f1-stats";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "F1 Telemetry Analyzer" },
      {
        name: "description",
        content: "Season standings, race stories, and telemetry from your F1 uploads.",
      },
      { property: "og:title", content: "F1 Telemetry Analyzer" },
      {
        property: "og:description",
        content: "Season standings, race stories, and telemetry from your F1 uploads.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MainPage,
});

const SEASONS = Array.from({ length: 10 }, (_, i) => i + 1);

const ACTION_CLS =
  "flex min-w-0 items-center justify-center gap-1 rounded-md border border-border bg-background/60 px-2 py-1.5 text-[10px] font-bold uppercase tracking-[0.06em] text-foreground/80 transition hover:border-[#333A48] hover:bg-[#151923] hover:text-foreground active:translate-y-px sm:gap-1.5 sm:px-3 sm:text-[11px] sm:tracking-[0.12em]";

function MainPage() {
  const [season, setSeason] = useState<number>(1);
  const cached = typeof window !== "undefined" ? loadCachedDashboardSessions() : null;
  const [sessions, setSessions] = useState<Session[]>(cached ?? []);
  const [loading, setLoading] = useState(!cached);
  const [err, setErr] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Fresh cache (<15s old, e.g. just came from a subpage): paint instantly,
    // skip the network round-trip entirely.
    if (!dashboardCacheIsFresh() || sessions.length === 0) {
      fetchDashboardSessions()
        .then((rows) => {
          if (!cancelled) setSessions(rows);
        })
        .catch((e) => {
          if (!cancelled) setErr(String(e));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onUploadSessionsUpdated = useCallback((reason: string) => {
    if (reason === "upload" || reason === "upload-with-errors") {
      if (reason === "upload") setUploadOpen(false);
      setErr(null);
      fetchDashboardSessions()
        .then(setSessions)
        .catch((error) => setErr(String(error)));
    }
  }, []);

  useEffect(() => {
    const saved = getSavedSeason();
    if (saved) setSeason(saved);
  }, []);

  const seasonSessions = useMemo(
    () => sessions.filter((s) => Number(s.season) === season),
    [sessions, season],
  );
  // Rounds follow the order tracks were first driven, so modded tracks slot in naturally.
  const rounds = useMemo(() => roundOrder(seasonSessions), [seasonSessions]);
  const [sortBy, setSortBy] = useState<SortKey>("round");
  useEffect(() => {
    const v = localStorage.getItem("f1.cards.sort") as SortKey | null;
    if (v && SORTS.some((o) => o.key === v)) setSortBy(v);
  }, []);
  const changeSort = (k: SortKey) => {
    setSortBy(k);
    localStorage.setItem("f1.cards.sort", k);
  };
  const trackGroups = useMemo(() => {
    const byRound = (a: any, b: any) =>
      (rounds.get(trackSlug(a.track)) ?? 999) - (rounds.get(trackSlug(b.track)) ?? 999) ||
      (a.category === "Sprint" ? -1 : 0) - (b.category === "Sprint" ? -1 : 0);
    const newest = (g: any) =>
      Math.max(0, ...g.sessions.map((s: Session) => Date.parse(s.created_at || "") || 0));
    const best = (g: any) => Math.min(99, ...g.sessions.map((s: Session) => racePosition(s) ?? 99));
    const cmp: Record<SortKey, (a: any, b: any) => number> = {
      round: byRound,
      newest: (a, b) => newest(b) - newest(a) || byRound(a, b),
      oldest: (a, b) => newest(a) - newest(b) || byRound(a, b),
      best: (a, b) => best(a) - best(b) || byRound(a, b),
      name: (a, b) => String(a.track).localeCompare(String(b.track)) || byRound(a, b),
    };
    return groupByTrack(seasonSessions).sort(cmp[sortBy]);
  }, [seasonSessions, rounds, sortBy]);

  const pick = (n: number) => {
    setSeason(n);
    setSavedSeason(n);
  };

  return (
    <>
      <ShellHeader crumbs={[{ label: `Season ${season}` }]} />
      <ShellPage>
        <section className="mb-3 border-y border-border bg-card/70 px-0 py-2 sm:mb-4 sm:border sm:px-3">
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-3">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">
                Season
              </span>
              <div className="flex min-w-0 flex-nowrap items-center gap-1 overflow-x-auto rounded-md border border-border bg-background/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {SEASONS.map((n) => (
                  <button
                    key={n}
                    onClick={() => pick(n)}
                    aria-pressed={season === n}
                    className={
                      "min-w-[28px] shrink-0 rounded-lg px-1.5 py-1.5 text-xs font-bold tabular-nums transition sm:min-w-[36px] sm:px-2 sm:text-sm " +
                      (season === n
                        ? "border-l-2 border-primary bg-primary/15 text-primary-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground")
                    }
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:flex sm:justify-end sm:gap-2">
              <Link
                to="/season/$season/title"
                params={{ season: String(season) }}
                className={ACTION_CLS}
              >
                <Trophy size={14} aria-hidden="true" />
                <span className="truncate">
                  Title<span className="hidden sm:inline"> Race</span>
                </span>
              </Link>
              <Link
                to="/season/$season/season-ai"
                params={{ season: String(season) }}
                className={ACTION_CLS}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span className="truncate">Season AI</span>
              </Link>
              <Link to="/records" className={ACTION_CLS}>
                <Timer size={14} aria-hidden="true" />
                <span className="truncate">Records</span>
              </Link>
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className={
                  ACTION_CLS +
                  " border-l-2 border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                }
                title="Upload telemetry for this season"
              >
                <Upload size={14} aria-hidden="true" />
                <span className="truncate">Upload</span>
              </button>
              <ShareButton season={season} />
            </div>
          </div>
        </section>

        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-widest text-white/60">
            Tracks · Season {season}
          </h2>
          <label className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
            Sort
            <select
              value={sortBy}
              onChange={(e) => changeSort(e.target.value as SortKey)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs font-semibold normal-case tracking-normal text-foreground"
            >
              {SORTS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {loading && <div className="text-white/50">Loading sessions…</div>}
        {err && <div className="text-red-400">Failed to load: {err}</div>}
        {!loading && trackGroups.length === 0 && (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
            No sessions available for Season {season} yet.
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {trackGroups.map((g) => (
            <TrackCard
              key={`${trackSlug(g.track)}::${g.category}`}
              season={season}
              track={g.track}
              category={g.category}
              sessions={g.sessions}
              round={rounds.get(trackSlug(g.track)) ?? null}
            />
          ))}
        </div>
      </ShellPage>
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Upload telemetry</DialogTitle>
            <DialogDescription>
              Drop JSON, TXT, or JSONL summaries and matching PNGT detail archives for Season{" "}
              {season}. You can select them together or choose the PNGT file first and add its JSON
              summary next. Each file must be 25 MB or smaller.
            </DialogDescription>
          </DialogHeader>
          <NativeTelemetryUpload season={season} onSessionsUpdated={onUploadSessionsUpdated} />
        </DialogContent>
      </Dialog>
    </>
  );
}

type SortKey = "round" | "newest" | "oldest" | "best" | "name";
const SORTS: { key: SortKey; label: string }[] = [
  { key: "round", label: "Round order" },
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "best", label: "Best finish" },
  { key: "name", label: "Track A–Z" },
];

function ShareButton({ season }: { season: number }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const onShare = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const detailedSessions = await fetchSessions(season);
      const res = await shareSeasonStats(seasonSummary(detailedSessions, season));
      setMsg(res === "shared" ? "Shared ✓" : "Image saved ✓");
    } catch {
      setMsg("Could not create the image");
    } finally {
      setBusy(false);
      setTimeout(() => setMsg(null), 4000);
    }
  };
  return (
    <>
      <button
        onClick={onShare}
        disabled={busy}
        className={ACTION_CLS + " disabled:cursor-not-allowed disabled:opacity-50"}
      >
        <Share2 size={14} aria-hidden="true" />
        <span className="truncate">
          {busy ? "Creating…" : "Share"}
          <span className="hidden sm:inline"> season card</span>
        </span>
      </button>
      {msg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
          <span className="rounded-full border border-border bg-card/95 px-4 py-2 text-xs font-semibold shadow-[0_10px_30px_-10px_rgba(0,0,0,0.9)] backdrop-blur">
            {msg}
          </span>
        </div>
      )}
    </>
  );
}

function TrackCard({
  season,
  track,
  category,
  sessions,
  round,
}: {
  season: number;
  track: string;
  category: string;
  sessions: Session[];
  round: number | null;
}) {
  const badgeAgg: Record<string, boolean> = {};
  sessions.forEach((s) => {
    const b = badgesFor(s);
    Object.entries(b).forEach(([k, v]) => {
      if (v) badgeAgg[k] = true;
    });
  });
  const positions = sessions.map(racePosition).filter((n): n is number => !!n);
  const bestPos = positions.length ? Math.min(...positions) : null;
  const [imgSrc, setImgSrc] = useState(trackMapUrl(track));
  const [imgOk, setImgOk] = useState(true);
  const triedFallback = useMemo(() => ({ v: false }), [track]);
  const display = titleCaseTrack(track);
  const isSprint = category === "Sprint";
  const isPractice = category === "Practice";
  // Headline result: the race session with the best finish
  const main = sessions
    .filter((s) => racePosition(s))
    .sort((a, b) => (racePosition(a) ?? 99) - (racePosition(b) ?? 99))[0];
  const fin = main ? racePosition(main) : null;
  const start = main?.starting_position ?? null;
  const gained = fin && start ? start - fin : null;
  // Retired with no classified finish: show the grid slot and the DNF instead of "no result".
  const dnfSession = !main
    ? sessions.find((s) => isRaceResultSession(s) && badgesFor(s).dnf)
    : undefined;
  const dnfStart = dnfSession?.starting_position ?? null;
  const dnfLaps = (() => {
    if (!dnfSession) return null;
    const me = String(
      dnfSession.race_story?.player_name || dnfSession.driver_name || "",
    ).toUpperCase();
    const row = (dnfSession.race_story?.classification ?? []).find(
      (e: any) => String(e?.name || "").toUpperCase() === me,
    );
    return Number(row?.laps) || null;
  })();
  return (
    <Link
      to="/season/$season/track/$track"
      params={{ season: String(season), track: trackSlug(track) }}
      search={{ cat: category }}
      className="group relative isolate flex min-h-[176px] flex-col overflow-hidden rounded-md border border-border bg-[#0F1219] transition duration-200 hover:border-[#333A48] hover:bg-[#151923] sm:min-h-[210px]"
    >
      {/* Track map as a large, faded background layer */}
      {imgOk ? (
        <img
          src={imgSrc}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="pointer-events-none absolute right-[-8%] top-10 -z-10 h-[68%] w-[82%] object-contain opacity-[0.28] saturate-[1.1] transition duration-300 group-hover:opacity-45"
          onError={() => {
            if (!triedFallback.v) {
              triedFallback.v = true;
              setImgSrc(trackMapFallbackUrl(track));
            } else setImgOk(false);
          }}
        />
      ) : (
        <div className="pointer-events-none absolute -right-4 -top-6 -z-10 text-[9rem] leading-none opacity-10">
          {trackFlag(track)}
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-[#080A0F]/25 via-transparent to-[#080A0F]/70" />
      <span
        className={
          "absolute inset-y-0 left-0 w-[2px] " +
          (isSprint ? "bg-amber-400" : isPractice ? "bg-slate-400" : "bg-[#ef3340]")
        }
      />

      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <div className="flex items-center gap-1.5">
          {round != null && (
            <span className="border border-border bg-[#080A0F] px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums text-foreground/80">
              R{round}
            </span>
          )}
          <span
            className={
              "rounded-sm px-1.5 py-0.5 text-[9px] font-black uppercase tracking-[0.12em] " +
              (isSprint
                ? "border border-amber-400/50 bg-amber-400/10 text-amber-300"
                : isPractice
                  ? "border border-slate-400/40 bg-slate-500/10 text-slate-300"
                  : "border border-[#ef3340]/50 bg-[#ef3340]/15 text-[#ff6b73]")
            }
          >
            {category}
          </span>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {badgeAgg.gs && <Tag color="#c084fc">GS</Tag>}
          {badgeAgg.win && <Tag color="#ffd700">W</Tag>}
          {badgeAgg.fl && <Tag color="#a855f7">FL</Tag>}
          {!badgeAgg.win && badgeAgg.podium && bestPos && <Tag color="#cd7f32">P{bestPos}</Tag>}
          {badgeAgg.dnf && <Tag color="#ef4444">DNF</Tag>}
        </div>
      </div>

      <div className="mt-auto flex flex-col gap-2 px-3 pb-3 pt-5 sm:px-3.5">
        <div className="flex items-center gap-2">
          <span className="text-lg leading-none">{trackFlag(track)}</span>
          <span className="min-w-0 text-base font-black uppercase tracking-tight text-foreground sm:text-lg">
            {display}
          </span>
        </div>
        <div className="border-t border-border/70 pt-2">
          {fin ? (
            <div className="flex items-end justify-between">
              <div className="flex items-baseline gap-2 font-mono tabular-nums">
                {start != null && <span className="text-sm text-muted-foreground">P{start}</span>}
                {start != null && <span className="text-white/30">→</span>}
                <span
                  className={
                    "text-2xl font-black leading-none " +
                    (fin === 1 ? "text-yellow-400" : fin <= 3 ? "text-orange-300" : "text-white")
                  }
                >
                  P{fin}
                </span>
              </div>
              {gained !== null && gained !== 0 && (
                <span
                  className={
                    "rounded-sm px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums " +
                    (gained > 0
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-red-500/15 text-red-400")
                  }
                >
                  {gained > 0 ? `▲ +${gained}` : `▼ ${gained}`}
                </span>
              )}
            </div>
          ) : dnfSession ? (
            <div className="flex items-end justify-between">
              <div className="flex items-baseline gap-2 font-mono tabular-nums">
                {dnfStart != null && (
                  <span className="text-sm text-muted-foreground">P{dnfStart}</span>
                )}
                {dnfStart != null && <span className="text-white/30">→</span>}
                <span className="text-2xl font-black leading-none text-red-400">DNF</span>
              </div>
              {dnfLaps != null && (
                <span className="rounded-sm bg-red-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-red-400">
                  Lap {dnfLaps}
                </span>
              )}
            </div>
          ) : (
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              No race result
            </div>
          )}
          <div className="mt-1.5 font-mono text-[9px] tabular-nums uppercase text-muted-foreground">
            {sessions.length} uploaded session{sessions.length === 1 ? "" : "s"}
          </div>
        </div>
      </div>
    </Link>
  );
}

function Tag({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span
      className="rounded-sm px-1.5 py-0.5 text-[10px] font-black text-black"
      style={{ background: color }}
    >
      {children}
    </span>
  );
}
