import { createFileRoute } from "@tanstack/react-router";
import { SeasonAiAnalyst } from "@/components/f1/SeasonAiAnalyst";
import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";
import { getActiveCareer } from "@/lib/career";

export const Route = createFileRoute("/season/$season/season-ai")({
  head: ({ params }) => ({
    meta: [
      { title: `Season AI Analyst · Season ${params.season} · F1 Telemetry` },
      {
        name: "description",
        content: `Ask questions about race results, driver pace, and championship trends in Season ${params.season}.`,
      },
    ],
  }),
  component: SeasonAiPage,
});

function SeasonAiPage() {
  const { season } = Route.useParams();

  return (
    <>
      <ShellHeader
        crumbs={[{ label: `Season ${season}`, to: "/" }, { label: "Season AI Analyst" }]}
      />
      <ShellPage>
        <div className="mb-4">
          <h1 className="text-xl font-black sm:text-2xl">Season AI Analyst · Season {season}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Compare results and performance across your uploaded race weekends.
          </p>
        </div>
        <SeasonAiAnalyst season={Number(season)} career={getActiveCareer()} />
      </ShellPage>
    </>
  );
}
