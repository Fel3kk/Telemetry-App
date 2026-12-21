import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { trackSlug } from "./f1-shell";

export const SESSION_LIST_COLUMNS =
  "id,season,driver_name,track_name,category,session_type,finishing_pos,starting_pos,created_at,session_date,career_slot";
export const SESSION_ANALYSIS_COLUMNS = `${SESSION_LIST_COLUMNS},results,race_story,stints`;
export const SESSION_DETAIL_COLUMNS = `${SESSION_ANALYSIS_COLUMNS},lap_history,other_driver_lap_histories,starting_fuel`;

export function telemetryQueryErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return String(error);
}

export function mapSessionRow<T extends Record<string, unknown>>(row: T) {
  return {
    ...row,
    season: Number(row.season ?? 1),
    category: row.category || "Race",
    created_at: row.created_at ?? row.session_date ?? "",
    starting_position: row.starting_position ?? row.starting_pos ?? null,
    finishing_position: row.finishing_position ?? row.finishing_pos ?? null,
    results: row.results ?? [],
    race_story: row.race_story ?? null,
    stints: row.stints ?? [],
    lap_history: row.lap_history ?? [],
    other_driver_lap_histories: row.other_driver_lap_histories ?? [],
  };
}

function matchesTrack(row: Record<string, unknown>, track: string) {
  return typeof row.track_name === "string" && trackSlug(row.track_name) === trackSlug(track);
}

export function weekendSessionsQuery(
  season: number,
  track: string,
  career: string | null,
  owner: string,
) {
  return queryOptions({
    queryKey: ["native-weekend-sessions", owner, career, season, track],
    staleTime: 60_000,
    queryFn: async () => {
      let query = supabase
        .from("telemetry_sessions")
        .select(SESSION_LIST_COLUMNS)
        .eq("season", season)
        .eq("user_id", owner);
      if (career) query = query.eq("career_slot", career);
      const { data, error } = await query.order("session_date", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as Array<Record<string, unknown>>)
        .map(mapSessionRow)
        .filter((session) => matchesTrack(session, track));
    },
  });
}

export function weekendAnalysisQuery(
  season: number,
  track: string,
  career: string | null,
  owner: string,
) {
  return queryOptions({
    queryKey: ["native-weekend-analysis", owner, career, season, track],
    staleTime: 60_000,
    queryFn: async () => {
      let indexQuery = supabase
        .from("telemetry_sessions")
        .select("id,track_name")
        .eq("season", season)
        .eq("user_id", owner);
      if (career) indexQuery = indexQuery.eq("career_slot", career);
      const { data: index, error: indexError } = await indexQuery.order("session_date", {
        ascending: true,
      });
      if (indexError) throw indexError;
      const trackNames = [
        ...new Set(
          ((index ?? []) as Array<Record<string, unknown>>)
            .filter((session) => matchesTrack(session, track))
            .flatMap((session) =>
              typeof session.track_name === "string" ? [session.track_name] : [],
            ),
        ),
      ];
      if (!trackNames.length) return [];

      let analysisQuery = supabase
        .from("telemetry_sessions")
        .select(SESSION_ANALYSIS_COLUMNS)
        .eq("season", season)
        .eq("user_id", owner)
        .in("track_name", trackNames);
      if (career) analysisQuery = analysisQuery.eq("career_slot", career);
      const { data, error } = await analysisQuery.order("session_date", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as Array<Record<string, unknown>>).map(mapSessionRow);
    },
  });
}

export function telemetryDetailQuery(
  id: string,
  owner: string,
  career: string | null,
  season?: number,
  track?: string,
) {
  return queryOptions({
    queryKey: ["native-weekend-telemetry", owner, season, track, career, id],
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    queryFn: async () => {
      let query = supabase
        .from("telemetry_sessions")
        .select(SESSION_DETAIL_COLUMNS)
        .eq("id", id)
        .eq("user_id", owner);
      if (career) query = query.eq("career_slot", career);
      const { data, error } = await query.single();
      if (error) throw error;
      return mapSessionRow(data as Record<string, unknown>);
    },
  });
}

export function seasonAnalysisQuery(season: number, owner: string, career: string | null) {
  return queryOptions({
    queryKey: ["native-season-analysis", owner, career, season],
    staleTime: 60_000,
    queryFn: async () => {
      let query = supabase
        .from("telemetry_sessions")
        .select(SESSION_ANALYSIS_COLUMNS)
        .eq("season", season)
        .eq("user_id", owner);
      if (career) query = query.eq("career_slot", career);
      const { data, error } = await query.order("session_date", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as Array<Record<string, unknown>>).map(mapSessionRow);
    },
  });
}
