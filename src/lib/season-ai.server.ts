import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./f1-shell";
import { aggregateSeasonAiContext, type SeasonAiSession } from "./season-ai";
import { callGemini, verifyUser } from "./ai-debrief.server";

type SessionIndex = Pick<
  SeasonAiSession,
  | "season"
  | "track_name"
  | "category"
  | "session_type"
  | "driver_name"
  | "starting_position"
  | "finishing_position"
  | "session_date"
  | "race_story"
  | "results"
> & { id: string };

const SYSTEM = `You are a precise Formula 1 career analyst for an F1 26 career.
Use only the supplied uploaded-session summary. Never invent results, teams, causes, or telemetry.
Use the lap-by-lap clean-pace median deltas as measured evidence; positive player_minus_teammate_median_seconds means the player was slower. State the comparable-lap count and avoid causal claims about tyre wear or safety cars.
For teammate qualifying, delta_seconds is the player's best lap minus the teammate's; positive means the player was slower.
Data is grouped by season. Keep season standings and points progression separate when comparing years; only describe a career-wide total when explicitly calculating one from the supplied season summaries.
Points progression, race classifications, qualifying deltas, double podiums, DNF records, grid gains, and constructor totals are derived from uploaded sessions and may be incomplete. Say when a requested detail is missing. Answer in 2–5 concise sentences, cite seasons, tracks, and values, and distinguish observed facts from interpretation.`;

const ANSWER_SCHEMA = {
  type: "OBJECT",
  properties: { answer: { type: "STRING" } },
  required: ["answer"],
};

function isRaceSession(session: SessionIndex) {
  const category = `${session.category} ${session.session_type || ""}`;
  return /race|sprint/i.test(category) && !/qualifying|shootout/i.test(category);
}

async function fetchPage(token: string, userId: string, career: string | null, offset: number) {
  const url = new URL(`${SUPABASE_URL}/rest/v1/telemetry_sessions`);
  url.searchParams.set(
    "select",
    "id,season,track_name,category,session_type,driver_name,starting_position:starting_pos,finishing_position:finishing_pos,session_date,race_story,results",
  );
  url.searchParams.set("user_id", `eq.${userId}`);
  url.searchParams.set(
    "or",
    "(category.ilike.*race*,category.ilike.*sprint*,category.ilike.*qualif*,session_type.ilike.*race*,session_type.ilike.*sprint*,session_type.ilike.*qualif*)",
  );
  url.searchParams.set("order", "season.asc,session_date.asc");
  url.searchParams.set("limit", "200");
  url.searchParams.set("offset", String(offset));
  if (career) url.searchParams.set("career_slot", `eq.${career}`);
  const response = await fetch(url, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) {
    throw new Error(`Could not load season telemetry (${response.status}).`);
  }
  return (await response.json()) as SessionIndex[];
}

async function fetchRecentTelemetry(
  token: string,
  userId: string,
  career: string | null,
  sessions: SessionIndex[],
) {
  const racesBySeason = new Map<number, SessionIndex[]>();
  for (const session of sessions) {
    if (!isRaceSession(session)) continue;
    const races = racesBySeason.get(session.season) || [];
    races.push(session);
    racesBySeason.set(session.season, races);
  }
  const ids = [...racesBySeason.values()].flatMap((races) =>
    races.slice(-4).map((session) => session.id),
  );
  if (!ids.length)
    return new Map<string, Pick<SeasonAiSession, "lap_history" | "other_driver_lap_histories">>();
  const details = new Map<
    string,
    Pick<SeasonAiSession, "lap_history" | "other_driver_lap_histories">
  >();

  for (let offset = 0; offset < ids.length; offset += 20) {
    const chunk = ids.slice(offset, offset + 20);
    const url = new URL(`${SUPABASE_URL}/rest/v1/telemetry_sessions`);
    url.searchParams.set("select", "id,lap_history,other_driver_lap_histories");
    url.searchParams.set("id", `in.(${chunk.join(",")})`);
    url.searchParams.set("user_id", `eq.${userId}`);
    if (career) url.searchParams.set("career_slot", `eq.${career}`);
    const response = await fetch(url, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) {
      throw new Error(`Could not load recent race telemetry (${response.status}).`);
    }
    const rows = (await response.json()) as Array<{
      id: string;
      lap_history?: SeasonAiSession["lap_history"];
      other_driver_lap_histories?: SeasonAiSession["other_driver_lap_histories"];
    }>;
    for (const row of rows) {
      details.set(row.id, {
        lap_history: row.lap_history,
        other_driver_lap_histories: row.other_driver_lap_histories,
      });
    }
  }
  return details;
}

export async function answerSeasonQuestion(input: {
  authorization: string | undefined;
  career: string | null;
  question: string;
  history: { q: string; a: string }[];
}) {
  const userId = await verifyUser(input.authorization);
  const token = input.authorization?.replace(/^Bearer\s+/i, "").trim();
  if (!userId || !token) return { ok: false as const, error: "Sign in to use the season analyst." };

  const rows: SessionIndex[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await fetchPage(token, userId, input.career, offset);
    rows.push(...page);
    if (page.length < 200) break;
  }
  const details = await fetchRecentTelemetry(token, userId, input.career, rows);
  const context = aggregateSeasonAiContext(rows.map((row) => ({ ...row, ...details.get(row.id) })));
  const priorConversation = input.history
    .map((item) => `User: ${item.q}\nAnalyst: ${item.a}`)
    .join("\n\n");
  const result = await callGemini(
    `All uploaded seasons data:\n${JSON.stringify(context)}\n\n${
      priorConversation ? `Earlier in this conversation:\n${priorConversation}\n\n` : ""
    }Question: ${input.question}`,
    ANSWER_SCHEMA,
    SYSTEM,
  );
  if (!result.ok) return result;
  const answer =
    result.json &&
    typeof result.json === "object" &&
    !Array.isArray(result.json) &&
    "answer" in result.json
      ? String(result.json.answer || "").slice(0, 2000)
      : "";
  return answer
    ? { ok: true as const, answer, model: result.model }
    : { ok: false as const, error: "The analyst returned no answer. Try another question." };
}
