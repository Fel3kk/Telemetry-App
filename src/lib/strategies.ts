// Tyre strategies are stored per user + track and shared across every season,
// session, and career slot for that track.

import { supabase } from "./supabase";
import { trackSlug } from "./f1-shell";
import { tyreStrategyTimeline } from "./tyre-strategy-timeline";
import type { ComparisonSession } from "./telemetry-comparison";

// Race distance (laps) per track, as run in this career (50% distance).
export const TRACK_LAPS: Record<string, number> = {
  melbourne: 29,
  shanghai: 28,
  suzuka: 27,
  sakhir: 29,
  jeddah: 25,
  miami: 29,
  imola: 32,
  monaco: 39,
  catalunya: 33,
  montreal: 35,
  austria: 36,
  austria_reverse: 36,
  silverstone: 26,
  silverstone_reverse: 26,
  spa: 22,
  hungaroring: 35,
  zandvoort_reverse: 36,
  zandvoort: 36,
  monza: 27,
  madrid: 29,
  baku: 26,
  singapore: 31,
  texas: 28,
  mexico: 36,
  brazil: 36,
  vegas: 25,
  losail: 29,
  abu_dhabi: 29,
};

export function trackLapLimit(trackKey: string): number | null {
  return TRACK_LAPS[trackKey] ?? null;
}

export type TrackStrategyPreset = {
  name: string;
  notes: string;
  stints: StrategyStint[];
};

export function trackStrategyPresets(trackKey: string): TrackStrategyPreset[] {
  const laps = trackLapLimit(trackKey);
  if (!laps || laps < 3) return [];
  const firstStop = Math.ceil(laps / 2);
  const firstTwoStops = Math.floor(laps / 3);
  const secondTwoStops = Math.floor((laps - firstTwoStops) / 2);
  return [
    {
      name: "Medium–Hard (1 stop)",
      notes: "Track-distance preset; adjust compounds and pit window to suit conditions.",
      stints: relayStints([
        { compound: "Medium", start_lap: 1, end_lap: firstStop },
        { compound: "Hard", start_lap: 1, end_lap: laps - firstStop },
      ]),
    },
    {
      name: "Soft–Medium–Hard (2 stops)",
      notes: "Track-distance preset; adjust compounds and pit windows to suit conditions.",
      stints: relayStints([
        { compound: "Soft", start_lap: 1, end_lap: firstTwoStops },
        { compound: "Medium", start_lap: 1, end_lap: secondTwoStops },
        {
          compound: "Hard",
          start_lap: 1,
          end_lap: laps - firstTwoStops - secondTwoStops,
        },
      ]),
    },
  ];
}

export type RaceStrategyCopy = {
  id: string;
  label: string;
  driver: string;
  position: number | null;
  stints: StrategyStint[];
};

export async function listRaceStrategyCopies(
  season: number,
  trackKey: string,
  career: string | null,
): Promise<RaceStrategyCopy[]> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) throw new Error(`Could not verify your account: ${userError.message}`);
  const owner = userData.user?.id;
  if (!owner) return [];

  let indexQuery = supabase
    .from("telemetry_sessions")
    .select("id,track_name,category,session_type,session_date")
    .eq("season", season)
    .eq("user_id", owner);
  if (career) indexQuery = indexQuery.eq("career_slot", career);
  const { data: indexRows, error: indexError } = await indexQuery.order("session_date", {
    ascending: false,
  });
  if (indexError) throw indexError;
  const selected = (indexRows ?? []).filter((row) => {
    const category = `${row.category || ""} ${row.session_type || ""}`;
    return (
      trackSlug(row.track_name) === trackSlug(trackKey) &&
      /race|sprint/i.test(category) &&
      !/qualifying|shootout/i.test(category)
    );
  });
  if (!selected.length) return [];

  let detailQuery = supabase
    .from("telemetry_sessions")
    .select(
      "id,driver_name,track_name,category,session_type,starting_position:starting_pos,finishing_position:finishing_pos,lap_history,other_driver_lap_histories,race_story",
    )
    .in(
      "id",
      selected.map((row) => row.id),
    )
    .eq("user_id", owner);
  if (career) detailQuery = detailQuery.eq("career_slot", career);
  const { data: detailRows, error: detailError } = await detailQuery;
  if (detailError) throw detailError;

  const byId = new Map((detailRows ?? []).map((row) => [row.id, row as ComparisonSession]));
  return selected.flatMap((session) => {
    const detail = byId.get(session.id);
    if (!detail) return [];
    return tyreStrategyTimeline(detail).drivers.flatMap((driver) => {
      const stints = driver.stints
        .filter(
          (stint) =>
            COMPOUNDS.includes(stint.compound as Compound) &&
            stint.startLap > 0 &&
            stint.endLap >= stint.startLap,
        )
        .map((stint) => ({
          compound: stint.compound,
          start_lap: stint.startLap,
          end_lap: stint.endLap,
        }));
      if (!stints.length) return [];
      return [
        {
          id: session.id,
          label: `${session.track_name} · ${session.category} · ${
            driver.position ? `P${driver.position} ` : ""
          }${driver.name}`,
          driver: driver.name,
          position: driver.position,
          stints,
        },
      ];
    });
  });
}

export type Compound = "Soft" | "Medium" | "Hard" | "Intermediate" | "Wet";

export const COMPOUNDS: Compound[] = ["Soft", "Medium", "Hard", "Intermediate", "Wet"];

export const COMPOUND_COLOR: Record<string, string> = {
  Soft: "#ef3340",
  Medium: "#f4d03f",
  Hard: "#e8e8e8",
  Intermediate: "#27ae60",
  Wet: "#2e86de",
};

export const COMPOUND_SHORT: Record<string, string> = {
  Soft: "S",
  Medium: "M",
  Hard: "H",
  Intermediate: "I",
  Wet: "W",
};

export function compoundText(c: string) {
  return c === "Hard" || c === "Medium" ? "#111" : "#fff";
}

export type StrategyStint = { compound: string; start_lap: number; end_lap: number };

export type Strategy = {
  id: string;
  user_id?: string;
  career_slot: string | null;
  track_key: string;
  season: number | null;
  name: string;
  notes: string;
  source: "race" | "custom";
  stints: StrategyStint[];
  created_at?: string;
  updated_at?: string;
};

export function stintLaps(s: StrategyStint) {
  return Math.max(0, Number(s.end_lap) - Number(s.start_lap) + 1);
}

export function totalLaps(stints: StrategyStint[]) {
  return stints.reduce((a, s) => a + stintLaps(s), 0);
}

// Recompute contiguous lap ranges from per-stint lap counts.
export function relayStints(stints: StrategyStint[]): StrategyStint[] {
  let lap = 1;
  return stints.map((s) => {
    const len = Math.max(1, stintLaps(s));
    const out = { compound: s.compound, start_lap: lap, end_lap: lap + len - 1 };
    lap += len;
    return out;
  });
}

export function formatStrategy(stints: StrategyStint[]) {
  return stints
    .map((s) => `${COMPOUND_SHORT[s.compound] ?? "?"} ${s.start_lap}–${s.end_lap}`)
    .join(" · ");
}

let sharedStrategyMigration: Promise<void> | null = null;

async function migrateOwnedStrategiesToShared(): Promise<void> {
  if (sharedStrategyMigration) return sharedStrategyMigration;
  sharedStrategyMigration = (async () => {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData?.user?.id;
    if (!uid) return;
    const { error } = await supabase
      .from("tyre_strategies")
      .update({ career_slot: null })
      .eq("user_id", uid)
      .not("career_slot", "is", null);
    if (error) throw error;
  })().catch((error) => {
    sharedStrategyMigration = null;
    throw error;
  });
  return sharedStrategyMigration;
}

export async function listStrategies(trackKey: string): Promise<Strategy[]> {
  // Universal per track: shared across every season and career slot.
  await migrateOwnedStrategiesToShared();
  const { data, error } = await supabase
    .from("tyre_strategies")
    .select("*")
    .eq("track_key", trackKey)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(normalize);
}

function normalize(row: any): Strategy {
  return {
    ...row,
    notes: row.notes ?? "",
    source: row.source === "race" ? "race" : "custom",
    stints: Array.isArray(row.stints) ? row.stints : [],
  };
}

export async function createStrategy(input: {
  track_key: string;
  season?: number | null;
  name: string;
  notes?: string;
  source?: "race" | "custom";
  stints: StrategyStint[];
}): Promise<Strategy> {
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData?.user?.id;
  if (!uid) throw new Error("Sign in to save strategies");
  const payload = {
    user_id: uid,
    career_slot: null,
    track_key: input.track_key,
    season: null,
    name: input.name,
    notes: input.notes ?? "",
    source: input.source ?? "custom",
    stints: input.stints,
  };
  const { data, error } = await supabase
    .from("tyre_strategies")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw error;
  return normalize(data);
}

export async function updateStrategy(id: string, patch: Partial<Strategy>): Promise<void> {
  const { error } = await supabase
    .from("tyre_strategies")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteStrategy(id: string): Promise<void> {
  const { error } = await supabase.from("tyre_strategies").delete().eq("id", id);
  if (error) throw error;
}
