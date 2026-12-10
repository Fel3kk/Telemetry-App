import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { appEmbedUrl, titleCaseTrack } from "@/lib/f1-shell";
import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";
import { QualifyingSimulation } from "@/components/f1/QualifyingSimulation";
import { ErsMapEditor } from "@/components/f1/ErsMapEditor";
import { AiDebrief } from "@/components/f1/AiDebrief";
import { SeasonStats } from "@/components/f1/SeasonStats";
import { AllTimeRecordsPage } from "@/components/f1/AllTimeRecordsPage";
import { TelemetryComparison } from "@/components/f1/TelemetryComparison";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/season/$season/track/$track/$view")({
  head: ({ params }) => {
    const title = `${LABELS[params.view] ?? params.view} · ${titleCaseTrack(params.track)} · F1 Telemetry`;
    const description = `Season ${params.season} ${titleCaseTrack(params.track)} ${LABELS[params.view] ?? params.view} from your uploaded F1 telemetry.`;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary" },
      ],
    };
  },
  component: ViewPage,
});

const LABELS: Record<string, string> = {
  standings: "Standings",
  "season-stats": "Season Stats",
  records: "All-Time Records",
  progress: "Season Progress",
  "quali-results": "Qualifying",
  "quali-simulation": "Qualifying Simulation",
  "ers-map": "ERS Map",
  "ai-debrief": "AI Race Engineer",
  grid: "Starting Grid",
  "race-story": "Race Story",
  compare: "Telemetry Comparison",
  graphs: "Graphs",
  data: "Laps",
  practice: "Practice",
};

const NATIVE_VIEWS = new Set([
  "compare",
  "quali-simulation",
  "ers-map",
  "ai-debrief",
  "season-stats",
  "records",
]);

function ViewPage() {
  const { season, track, view } = Route.useParams();
  const { cat } = Route.useSearch();
  const label = LABELS[view] ?? view;
  const trackDisplay = titleCaseTrack(track);
  const src = appEmbedUrl({ season: Number(season), track, view, cat });
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (NATIVE_VIEWS.has(view)) return;
    setLoading(true);
    setSlow(false);
    setLoadError(false);
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    const timeout = setTimeout(() => {
      setLoading(false);
      setLoadError(true);
    }, 20_000);
    const onMsg = (e: MessageEvent) => {
      if (e?.data && e.data.type === "f1-embed-ready") {
        clearTimeout(timeout);
        setLoading(false);
        setLoadError(e.data.status === "error");
      }
    };
    window.addEventListener("message", onMsg);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(timeout);
      window.removeEventListener("message", onMsg);
    };
  }, [src, view, retry]);

  if (view === "assignments") {
    return <Navigate to="/season/$season/teammate" params={{ season }} />;
  }

  if (view === "records") {
    return (
      <AllTimeRecordsPage
        embeddedContext={{
          season: Number(season),
          track,
          cat,
        }}
      />
    );
  }

  return (
    <>
      <ShellHeader
        crumbs={[
          { label: `Season ${season}`, to: "/" },
          {
            label: cat ? `${trackDisplay} · ${cat}` : trackDisplay,
            to: "/season/$season/track/$track",
            params: { season, track },
            search: { cat },
          },
          { label },
        ]}
      />
      <ShellPage>
        <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:justify-between">
          <h1 className="min-w-0 truncate text-xl font-black sm:text-2xl">{label}</h1>
          <Link
            to="/season/$season/track/$track"
            params={{ season, track }}
            search={{ cat }}
            className="max-w-40 truncate rounded-md border border-border px-3 py-3 text-[11px] font-semibold hover:bg-accent sm:max-w-none sm:text-xs"
          >
            ← Back to {trackDisplay}
          </Link>
        </div>
        {view === "quali-simulation" ? (
          <QualifyingSimulation season={Number(season)} track={track} cat={cat} />
        ) : view === "ers-map" ? (
          <ErsMapEditor season={Number(season)} track={track} cat={cat} />
        ) : view === "ai-debrief" ? (
          <AiDebrief season={Number(season)} track={track} cat={cat} />
        ) : view === "season-stats" ? (
          <SeasonStats season={Number(season)} />
        ) : view === "compare" ? (
          <TelemetryComparison season={Number(season)} track={track} cat={cat} />
        ) : (
          <div className="relative -mx-3 overflow-hidden rounded-none border-0 bg-transparent sm:mx-0 sm:rounded-lg sm:border sm:border-white/10 sm:bg-black/30">
            {loading && (
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0a0a0f]/90 backdrop-blur-sm">
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-red-500" />
                <div className="text-sm font-semibold text-white/80">Loading {label}…</div>
                <div className="text-xs text-white/40">
                  {slow
                    ? "Fetching telemetry from the database (first load can take 10–15s)"
                    : "Preparing charts and race data"}
                </div>
              </div>
            )}
            {loadError && (
              <div
                role="alert"
                className="absolute inset-0 z-20 flex items-center justify-center bg-[#0a0a0f]/95 p-5 text-center"
              >
                <div className="max-w-sm space-y-3">
                  <p className="text-sm text-white/80">
                    Telemetry did not finish loading. Check your connection and try again.
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setLoading(true);
                      setRetry((value) => value + 1);
                    }}
                  >
                    Retry
                  </Button>
                </div>
              </div>
            )}
            <iframe
              key={`${src}-${retry}`}
              title={label}
              src={src}
              className="min-h-[70vh] w-full sm:min-h-[85vh]"
            />
          </div>
        )}
      </ShellPage>
    </>
  );
}
