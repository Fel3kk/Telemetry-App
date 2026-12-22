import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { titleCaseTrack } from "@/lib/f1-shell";
import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";
import { QualifyingSimulation } from "@/components/f1/QualifyingSimulation";
import { ErsMapEditor } from "@/components/f1/ErsMapEditor";
import { AiDebrief } from "@/components/f1/AiDebrief";
import { SeasonStats } from "@/components/f1/SeasonStats";
import { AllTimeRecordsPage } from "@/components/f1/AllTimeRecordsPage";
import { TelemetryComparison } from "@/components/f1/TelemetryComparison";
import { RaceEngineering } from "@/components/f1/RaceEngineering";
import { NativeDetailedTelemetryPage } from "@/components/f1/NativeDetailedTelemetryPage";
import { NativeGraphsPage } from "@/components/f1/NativeGraphsPage";
import { NativeWeekendViews } from "@/components/f1/NativeWeekendViews";
import { AnalyzerView } from "@/components/f1/AnalyzerView";
import { SeasonAiAnalyst } from "@/components/f1/SeasonAiAnalyst";
import { getActiveCareer } from "@/lib/career";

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
  "season-ai": "Season AI Analyst",
  grid: "Starting Grid",
  "race-story": "Race Story",
  compare: "Telemetry Comparison",
  "race-engineering": "Race Engineering",
  graphs: "Graphs",
  "detailed-telemetry": "Detailed Telemetry",
  data: "Laps",
  practice: "Practice",
};

function ViewPage() {
  const { season, track, view } = Route.useParams();
  const { cat, ersSourceSessionId, ersSourceDriverIndex, ersSourceLapNumber } = Route.useSearch();
  const label = LABELS[view] ?? view;
  const trackDisplay = titleCaseTrack(track);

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
            className="max-w-40 truncate rounded-sm border border-border bg-[#0F1219] px-3 py-2 text-[11px] font-bold uppercase tracking-wide hover:border-[#333A48] hover:bg-[#151923] sm:max-w-none sm:text-xs"
          >
            ← Back to {trackDisplay}
          </Link>
        </div>
        {view === "quali-simulation" ? (
          <QualifyingSimulation season={Number(season)} track={track} cat={cat} />
        ) : view === "ers-map" ? (
          <ErsMapEditor
            season={Number(season)}
            track={track}
            cat={cat}
            initialSourceSessionId={ersSourceSessionId}
            initialSourceDriverIndex={ersSourceDriverIndex}
            initialSourceLapNumber={ersSourceLapNumber}
          />
        ) : view === "ai-debrief" ? (
          <AiDebrief season={Number(season)} track={track} cat={cat} />
        ) : view === "season-stats" ? (
          <SeasonStats season={Number(season)} />
        ) : view === "compare" ? (
          <TelemetryComparison season={Number(season)} track={track} cat={cat} />
        ) : view === "race-engineering" ? (
          <RaceEngineering season={Number(season)} track={track} />
        ) : view === "graphs" ? (
          <NativeGraphsPage season={Number(season)} track={track} cat={cat} />
        ) : view === "detailed-telemetry" ? (
          <NativeDetailedTelemetryPage season={Number(season)} track={track} cat={cat} />
        ) : view === "season-ai" ? (
          <SeasonAiAnalyst career={getActiveCareer()} />
        ) : ["standings", "progress", "quali-results", "grid", "data"].includes(view) ? (
          <NativeWeekendViews season={Number(season)} track={track} view={view} cat={cat} />
        ) : (
          <AnalyzerView season={Number(season)} track={track} view={view} cat={cat} />
        )}
      </ShellPage>
    </>
  );
}
