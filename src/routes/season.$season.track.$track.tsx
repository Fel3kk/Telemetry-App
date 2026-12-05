import { createFileRoute, Outlet } from "@tanstack/react-router";
import { WeekendTelemetryProvider } from "@/components/f1/WeekendTelemetryContext";

type Search = { cat?: string };

export const Route = createFileRoute("/season/$season/track/$track")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    cat: typeof s.cat === "string" ? s.cat : undefined,
  }),
  component: TrackWeekendLayout,
});

function TrackWeekendLayout() {
  const { season, track } = Route.useParams();
  return (
    <WeekendTelemetryProvider season={Number(season)} track={track}>
      <Outlet />
    </WeekendTelemetryProvider>
  );
}
