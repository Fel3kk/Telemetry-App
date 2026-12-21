import { z } from "zod";
import { SUPABASE_ANON_KEY, SUPABASE_URL, trackSlug } from "./f1-shell";
import { callGemini, verifyUser } from "./ai-debrief.server";

type TyreLap = {
  lap?: number | string;
  lap_time?: string;
  ms?: number;
  pit_status?: number | string;
  sc_status?: number | string;
  in_lap?: boolean;
  out_lap?: boolean;
  is_valid?: boolean;
  invalid?: boolean;
  current_tyre_compound?: string;
  tyre_wear?: Record<string, number | string | null | undefined>;
};

type StrategySession = {
  id: string;
  track_name: string;
  category: string;
  session_type?: string | null;
  session_date?: string | null;
  stints?: {
    "start-lap"?: number | string;
    "end-lap"?: number | string;
    "tyre-set-data"?: { "visual-tyre-compound"?: string };
  }[];
  lap_history?: TyreLap[];
};

const AI_STRATEGY_SCHEMA = {
  type: "OBJECT",
  properties: {
    name: { type: "STRING" },
    rationale: { type: "STRING" },
    stints: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          compound: {
            type: "STRING",
            enum: ["Soft", "Medium", "Hard", "Intermediate", "Wet"],
          },
          laps: { type: "INTEGER" },
        },
        required: ["compound", "laps"],
      },
    },
  },
  required: ["name", "rationale", "stints"],
};

const SYSTEM = `You are a Formula 1 strategy engineer. Recommend a tyre strategy for the supplied exact race distance.
Use historical telemetry as evidence about compound pace trends, observed tyre wear, and recorded safety-car/VSC activity. A pace trend is observational and is not proof of tyre degradation. A small uploaded sample is not a forecast of future safety-car probability.
When the user has no relevant history, say that in the rationale and provide a conservative baseline without claiming circuit-specific degradation or safety-car likelihood.
Return 1–5 stints using only Soft, Medium, Hard, Intermediate, or Wet. Stint lap counts must be positive integers and sum exactly to race_laps. Prefer dry compounds unless the supplied data clearly supports wet-weather tyres.`;

function lapSeconds(value: unknown): number | null {
  const parsed = String(value ?? "")
    .trim()
    .match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (parsed) {
    const seconds = Number(parsed[1] || 0) * 60 + Number(parsed[2]);
    return seconds > 0 ? seconds : null;
  }
  return null;
}

function lapTime(lap: TyreLap) {
  const seconds = lapSeconds(lap.lap_time);
  if (seconds != null) return seconds;
  return Number.isFinite(lap.ms) && Number(lap.ms) > 0 ? Number(lap.ms) / 1000 : null;
}

function neutralized(value: unknown) {
  const status = String(value ?? "").trim();
  return /SAFETY|VSC|RED|\bSC\b/i.test(status) || Number(status) > 0;
}

function mean(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function stintEvidence(session: StrategySession) {
  const laps = Array.isArray(session.lap_history) ? session.lap_history : [];
  const stints = Array.isArray(session.stints) ? session.stints : [];
  return {
    track: session.track_name,
    category: session.category,
    safety_car_or_vsc_laps: laps.filter((lap) => neutralized(lap.sc_status)).length,
    stints: stints.map((stint) => {
      const start = Number(stint["start-lap"]);
      const end = Number(stint["end-lap"]);
      const compound = String(stint["tyre-set-data"]?.["visual-tyre-compound"] || "Unknown");
      const cleanTimes = laps
        .filter((lap) => {
          const number = Number(lap.lap);
          return (
            number >= start &&
            number <= end &&
            number > 1 &&
            Number(lap.pit_status || 0) === 0 &&
            !lap.in_lap &&
            !lap.out_lap &&
            !lap.invalid &&
            lap.is_valid !== false &&
            !neutralized(lap.sc_status) &&
            lapTime(lap) != null
          );
        })
        .map((lap) => lapTime(lap) as number);
      const split = Math.max(1, Math.floor(cleanTimes.length / 2));
      const early = mean(cleanTimes.slice(0, split));
      const late = mean(cleanTimes.slice(-split));
      const wearSamples = laps
        .filter((lap) => Number(lap.lap) >= start && Number(lap.lap) <= end)
        .flatMap((lap) => {
          const values = Object.values(lap.tyre_wear || {})
            .map(Number)
            .filter((value) => Number.isFinite(value));
          return values.length
            ? [values.reduce((sum, value) => sum + value, 0) / values.length]
            : [];
        });
      return {
        compound,
        start_lap: start,
        end_lap: end,
        recorded_laps: Math.max(0, end - start + 1),
        clean_lap_pace_change_seconds:
          early != null && late != null ? Math.round((late - early) * 1000) / 1000 : null,
        observed_tyre_wear_start_end:
          wearSamples.length > 1
            ? [
                Math.round(wearSamples[0] * 10) / 10,
                Math.round(wearSamples[wearSamples.length - 1] * 10) / 10,
              ]
            : null,
      };
    }),
  };
}

async function fetchRows(
  token: string,
  userId: string,
  season: number,
  career: string | null,
  trackKey: string,
) {
  const listUrl = new URL(`${SUPABASE_URL}/rest/v1/telemetry_sessions`);
  listUrl.searchParams.set("select", "id,track_name,category,session_type,session_date");
  listUrl.searchParams.set("user_id", `eq.${userId}`);
  listUrl.searchParams.set("season", `eq.${season}`);
  listUrl.searchParams.set("order", "session_date.desc");
  listUrl.searchParams.set("limit", "500");
  if (career) listUrl.searchParams.set("career_slot", `eq.${career}`);
  const listResponse = await fetch(listUrl, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!listResponse.ok) {
    throw new Error(`Could not load race history (${listResponse.status}).`);
  }
  const sessions = (await listResponse.json()) as Omit<StrategySession, "stints" | "lap_history">[];
  const matching = sessions
    .filter((session) => {
      const category = `${session.category} ${session.session_type || ""}`;
      return (
        trackSlug(session.track_name) === trackSlug(trackKey) &&
        /race|sprint/i.test(category) &&
        !/qualifying|shootout/i.test(category)
      );
    })
    .slice(0, 5);
  const result: StrategySession[] = [];

  for (let offset = 0; offset < matching.length; offset += 20) {
    const ids = matching.slice(offset, offset + 20).map((session) => session.id);
    if (!ids.length) continue;
    const detailUrl = new URL(`${SUPABASE_URL}/rest/v1/telemetry_sessions`);
    detailUrl.searchParams.set(
      "select",
      "id,track_name,category,session_type,session_date,stints,lap_history",
    );
    detailUrl.searchParams.set("id", `in.(${ids.join(",")})`);
    detailUrl.searchParams.set("user_id", `eq.${userId}`);
    detailUrl.searchParams.set("season", `eq.${season}`);
    if (career) detailUrl.searchParams.set("career_slot", `eq.${career}`);
    const detailResponse = await fetch(detailUrl, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
    if (!detailResponse.ok) {
      throw new Error(`Could not load tyre telemetry (${detailResponse.status}).`);
    }
    result.push(...((await detailResponse.json()) as StrategySession[]));
  }
  return result.sort((a, b) => String(a.session_date).localeCompare(String(b.session_date)));
}

export async function generateAiStrategy(input: {
  authorization: string | undefined;
  season: number;
  career: string | null;
  trackKey: string;
  raceLaps: number;
}) {
  const userId = await verifyUser(input.authorization);
  const token = input.authorization?.replace(/^Bearer\s+/i, "").trim();
  if (!userId || !token) {
    return { ok: false as const, error: "Sign in to generate a strategy recommendation." };
  }

  const history = await fetchRows(token, userId, input.season, input.career, input.trackKey);
  const context = {
    track: input.trackKey,
    race_laps: input.raceLaps,
    historical_race_count: history.length,
    historical_neutralization: {
      sessions_with_sc_or_vsc: history.filter((session) =>
        (session.lap_history || []).some((lap) => neutralized(lap.sc_status)),
      ).length,
      recorded_neutralization_laps: history.reduce(
        (sum, session) =>
          sum + (session.lap_history || []).filter((lap) => neutralized(lap.sc_status)).length,
        0,
      ),
    },
    historical_stints: history.map(stintEvidence),
  };
  const result = await callGemini(
    `Create a tyre strategy recommendation from this data:\n${JSON.stringify(context)}`,
    AI_STRATEGY_SCHEMA,
    SYSTEM,
  );
  if (!result.ok) return result;
  if (!result.json || typeof result.json !== "object" || Array.isArray(result.json)) {
    return { ok: false as const, error: "The AI returned an invalid strategy. Try again." };
  }

  const response = result.json as {
    name?: unknown;
    rationale?: unknown;
    stints?: unknown;
  };
  const stintsSchema = z
    .array(
      z.object({
        compound: z.enum(["Soft", "Medium", "Hard", "Intermediate", "Wet"]),
        laps: z.number().int().min(1).max(input.raceLaps),
      }),
    )
    .min(1)
    .max(5);
  const parsedStints = stintsSchema.safeParse(response.stints);
  if (!parsedStints.success) {
    return { ok: false as const, error: "The AI returned invalid stint details. Try again." };
  }
  const total = parsedStints.data.reduce((sum, stint) => sum + stint.laps, 0);
  if (total !== input.raceLaps) {
    return {
      ok: false as const,
      error: `The AI recommendation totals ${total} laps instead of ${input.raceLaps}. Try again.`,
    };
  }
  let lap = 1;
  const stints = parsedStints.data.map((stint) => {
    const result = {
      compound: stint.compound,
      start_lap: lap,
      end_lap: lap + stint.laps - 1,
    };
    lap += stint.laps;
    return result;
  });
  const name = String(response.name || "AI recommended strategy")
    .trim()
    .slice(0, 100);
  const notes = String(response.rationale || "")
    .trim()
    .slice(0, 1000);
  if (!notes) {
    return { ok: false as const, error: "The AI returned no strategy rationale. Try again." };
  }
  return { ok: true as const, name, notes, stints, model: result.model };
}
