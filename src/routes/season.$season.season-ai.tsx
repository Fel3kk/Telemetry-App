import { createFileRoute } from "@tanstack/react-router";
import { SeasonAiAnalyst } from "@/components/f1/SeasonAiAnalyst";
import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";
import { getActiveCareer } from "@/lib/career";

export const Route = createFileRoute("/season/$season/season-ai")({
  head: () => ({
    meta: [
      { title: `Career AI Analyst · All Seasons · F1 Telemetry` },
      {
        name: "description",
        content:
          "Ask questions about race results, driver pace, and championship trends across all uploaded seasons.",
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
          <h1 className="text-xl font-black sm:text-2xl">Career AI Analyst · All Seasons</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Compare stats and performance across every season with uploaded race weekends.
          </p>
        </div>
        <SeasonAiAnalyst career={getActiveCareer()} />
      </ShellPage>
    </>
  );
}
