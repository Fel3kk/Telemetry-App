import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { trackSlug } from "./f1-shell";
import type { ComparisonSession } from "./telemetry-comparison";

export function comparisonSessionsQuery(season: number, track: string, career: string | null, owner: string) {
  return queryOptions({
    queryKey: ["comparison-sessions", owner, career, season, track],
    staleTime: 30_000,
    queryFn: async () => {
      let query = supabase.from("telemetry_sessions").select("id,driver_name,track_name,category,session_type").eq("season", season).eq("user_id", owner);
      if (career) query = query.eq("career_slot", career);
      const { data, error } = await query;
      if (error) throw error;
      return ((data ?? []) as ComparisonSession[]).filter((s) => trackSlug(s.track_name) === trackSlug(track));
    },
  });
}
export function comparisonDetailQuery(id: string, owner: string, career: string | null) {
  return queryOptions({
    queryKey: ["comparison-detail", owner, career, id],
    enabled: Boolean(id), staleTime: 30_000, gcTime: 60_000,
    queryFn: async () => {
      let query = supabase.from("telemetry_sessions").select("id,driver_name,track_name,category,session_type,lap_history,other_driver_lap_histories,race_story").eq("id", id).eq("user_id", owner);
      if (career) query = query.eq("career_slot", career);
      const { data, error } = await query.single();
      if (error) throw error;
      return data as ComparisonSession;
    },
  });
}