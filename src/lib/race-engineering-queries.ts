import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { trackSlug } from "./f1-shell";
import { isEngineeringSession, type EngineeringSession } from "./race-engineering";

type EngineeringSessionRow = Pick<
  EngineeringSession,
  "id" | "category" | "session_type" | "session_date"
> & {
  track_name: string;
};

export function raceEngineeringQuery(
  season: number,
  track: string,
  career: string | null,
  owner: string,
) {
  return queryOptions({
    queryKey: ["race-engineering-sessions", owner, career, season, track],
    staleTime: 60_000,
    queryFn: async (): Promise<EngineeringSession[]> => {
      let listQuery = supabase
        .from("telemetry_sessions")
        .select("id,track_name,category,session_type,session_date")
        .eq("season", season)
        .eq("user_id", owner);
      if (career) listQuery = listQuery.eq("career_slot", career);
      const { data: sessionRows, error: listError } = await listQuery.order("session_date", {
        ascending: true,
      });
      if (listError) throw listError;

      const selected = ((sessionRows ?? []) as EngineeringSessionRow[]).filter(
        (session) =>
          trackSlug(session.track_name) === trackSlug(track) && isEngineeringSession(session),
      );
      if (!selected.length) return [];

      let detailQuery = supabase
        .from("telemetry_sessions")
        .select("id,category,session_type,session_date,lap_history")
        .eq("season", season)
        .eq("user_id", owner)
        .in(
          "id",
          selected.map((session) => session.id),
        );
      if (career) detailQuery = detailQuery.eq("career_slot", career);
      const { data: details, error: detailError } = await detailQuery.order("session_date", {
        ascending: true,
      });
      if (detailError) throw detailError;

      return (details ?? []).map((session) => ({
        id: session.id,
        category: session.category || "Practice",
        session_type: session.session_type,
        session_date: session.session_date,
        lap_history: Array.isArray(session.lap_history) ? session.lap_history : [],
      }));
    },
  });
}
