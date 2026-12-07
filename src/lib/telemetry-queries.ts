import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { trackSlug } from "./f1-shell";

export const SESSION_LIST_COLUMNS = "id,season,driver_name,track_name,category,session_type,finishing_pos,starting_pos,created_at,session_date,career_slot";
export const SESSION_ANALYSIS_COLUMNS = `${SESSION_LIST_COLUMNS},results,race_story,stints`;
export const SESSION_DETAIL_COLUMNS = `${SESSION_ANALYSIS_COLUMNS},lap_history,other_driver_lap_histories,starting_fuel,session_info`;

export function mapSessionRow<T extends Record<string, any>>(row: T) {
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

function scoped(query: any, owner: string, career: string | null) {
  let next = query.eq("user_id", owner);
  if (career) next = next.eq("career_slot", career);
  return next;
}

export function weekendSessionsQuery(season: number, track: string, career: string | null, owner: string) {
  return queryOptions({
    queryKey: ["native-weekend-sessions", owner, career, season, track],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await scoped(
        supabase.from("telemetry_sessions").select(SESSION_LIST_COLUMNS).eq("season", season),
        owner,
        career,
      ).order("session_date", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(mapSessionRow).filter((s: any) => trackSlug(s.track_name) === trackSlug(track));
    },
  });
}

export function weekendAnalysisQuery(season: number, track: string, career: string | null, owner: string) {
  return queryOptions({
    queryKey: ["native-weekend-analysis", owner, career, season, track],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await scoped(
        supabase.from("telemetry_sessions").select(SESSION_ANALYSIS_COLUMNS).eq("season", season),
        owner,
        career,
      ).order("session_date", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(mapSessionRow).filter((s: any) => trackSlug(s.track_name) === trackSlug(track));
    },
  });
}

export function telemetryDetailQuery(id: string, owner: string, career: string | null) {
  return queryOptions({
    queryKey: ["native-session-detail", owner, career, id],
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    queryFn: async () => {
      const { data, error } = await scoped(
        supabase.from("telemetry_sessions").select(SESSION_DETAIL_COLUMNS).eq("id", id),
        owner,
        career,
      ).single();
      if (error) throw error;
      return mapSessionRow(data);
    },
  });
}

export function seasonAnalysisQuery(season: number, owner: string, career: string | null) {
  return queryOptions({
    queryKey: ["native-season-analysis", owner, career, season],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await scoped(
        supabase.from("telemetry_sessions").select(SESSION_ANALYSIS_COLUMNS).eq("season", season),
        owner,
        career,
      ).order("session_date", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(mapSessionRow);
    },
  });
}
