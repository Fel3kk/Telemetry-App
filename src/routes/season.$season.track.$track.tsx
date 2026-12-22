import { createFileRoute, Outlet } from "@tanstack/react-router";

type Search = {
  cat?: string;
  ersSourceSessionId?: string;
  ersSourceDriverIndex?: number;
  ersSourceLapNumber?: number;
};

export const Route = createFileRoute("/season/$season/track/$track")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    cat: typeof s.cat === "string" ? s.cat : undefined,
    ersSourceSessionId: typeof s.ersSourceSessionId === "string" ? s.ersSourceSessionId : undefined,
    ersSourceDriverIndex:
      Number.isInteger(Number(s.ersSourceDriverIndex)) && Number(s.ersSourceDriverIndex) >= 0
        ? Number(s.ersSourceDriverIndex)
        : undefined,
    ersSourceLapNumber:
      Number.isInteger(Number(s.ersSourceLapNumber)) && Number(s.ersSourceLapNumber) > 0
        ? Number(s.ersSourceLapNumber)
        : undefined,
  }),
  component: () => <Outlet />,
});
