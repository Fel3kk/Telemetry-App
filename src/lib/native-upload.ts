import { canonicalTeam, normalizeDriver } from "./driver-identity";

export type UploadStatus = {
  name: string;
  status: "pending" | "working" | "ok" | "error";
  message: string;
};

export type UploadSession = {
  driver_name: string;
  track_name: string;
  session_date: string;
  starting_pos: number | null;
  finishing_pos: number | null;
  lap_history: unknown[];
  other_driver_lap_histories: unknown[];
  starting_fuel: number | null;
  stints: unknown[];
  results: unknown[];
  category: string;
  session_type: string | null;
  season: number;
  race_story: unknown | null;
};

function numberValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const valueNumber = Number(value);
  return Number.isFinite(valueNumber) ? valueNumber : null;
}

function entryName(entry: any): string {
  return normalizeDriver(entry?.name || entry?.driver_name || entry?.["driver-name"]);
}

function isSummary(value: unknown): value is Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, any>;
  return Boolean(
    row.track_name &&
      !row["session-info"] &&
      (Array.isArray(row.lap_history) ||
        Array.isArray(row.classification) ||
        Array.isArray(row.results) ||
        row.finishing_position != null ||
        Array.isArray(row.race_story?.classification)),
  );
}

export function inferCategory(fileName: string): string {
  const name = fileName.toLowerCase();
  if (name.includes("shootout") || name.includes("sprint_shootout")) return "Sprint Shootout";
  if (name.includes("qualifying") || name.includes("quali")) return "Qualifying";
  if (name.includes("sprint")) return "Sprint";
  if (/practi[cs]e|fp1|fp2|fp3/.test(name)) return "Practice";
  if (name.includes("time trial") || name.includes("tt")) return "Time Trial";
  return "Race";
}

export function normalizeSummary(row: Record<string, any>, season: number, fallbackCategory: string): UploadSession {
  const rawClassification = Array.isArray(row.classification)
    ? row.classification
    : Array.isArray(row.race_story?.classification)
      ? row.race_story.classification
      : [];
  const classification = rawClassification
    .filter((entry: any) => entryName(entry))
    .map((entry: any) => {
      const status = String(entry.status || entry["result-status"] || "").toUpperCase();
      const isDnf = entry.is_dnf === true || Boolean(status && !/FINISHED|ACTIVE/.test(status));
      return {
        ...entry,
        name: entryName(entry),
        team: canonicalTeam(entry.team || entry["team-name"] || ""),
        position: numberValue(entry.position),
        status: status || (isDnf ? "DNF" : "FINISHED"),
        points: numberValue(entry.points) ?? 0,
        is_dnf: isDnf,
        is_player: entry.is_player === true || entry["is-player"] === true || undefined,
      };
    })
    .sort((a: any, b: any) => (a.position || 99) - (b.position || 99));

  const fullName = normalizeDriver(row.driver_name);
  let player = classification.find((entry: any) => entry.is_player);
  if (!player && fullName) {
    const fullParts = fullName.split(" ");
    const surname = fullParts[fullParts.length - 1];
    const candidates = classification.filter((entry: any) => entry.name === fullName || entry.name.endsWith(` ${surname}`) || entry.name === surname);
    if (candidates.length === 1) player = candidates[0];
  }
  const playerName = player?.name || normalizeDriver(row.race_story?.player_name) || fullName;

  const results = Array.isArray(row.results) && row.results.length
    ? row.results.map((entry: any) => ({
        ...entry,
        name: entryName(entry),
        team: canonicalTeam(entry.team || entry["team-name"] || ""),
      }))
    : classification.map((entry: any) => ({
        name: entry.name,
        team: entry.team,
        position: entry.position,
        best_lap: entry.best_lap || entry.best_lap_time || entry.best_lap_str || "N/A",
      }));

  const grid = classification
    .map((entry: any) => ({
      position: numberValue(entry.grid_position ?? entry.starting_position ?? entry.grid),
      name: entry.name,
      team: entry.team,
    }))
    .filter((entry: any) => Number(entry.position) > 0);
  const gridValid = grid.length > 2 && new Set(grid.map((entry: any) => entry.position)).size === grid.length;

  const category = row.category || row.session_type || fallbackCategory;
  const raceLike = /race|sprint/i.test(String(category)) && !/shootout|quali/i.test(String(category));
  const baseStory = row.race_story && typeof row.race_story === "object" ? row.race_story : {};
  const raceStory = raceLike
    ? {
        position_history: [],
        podium: [],
        overtakes_made: [],
        overtakes_suffered: [],
        pace_delta: [],
        speed_traps: [],
        fastest_lap: null,
        starting_grid: gridValid ? grid.sort((a: any, b: any) => a.position - b.position) : [],
        ...baseStory,
        player_name: playerName,
        player_team: baseStory.player_team || player?.team || "",
        classification: classification.length ? classification : baseStory.classification || [],
      }
    : row.race_story || null;

  return {
    driver_name: playerName,
    track_name: String(row.track_name),
    session_date: String(row.created_at || new Date().toISOString()),
    starting_pos: numberValue(row.starting_position ?? player?.grid_position),
    finishing_pos: numberValue(row.finishing_position ?? player?.position),
    lap_history: Array.isArray(row.lap_history) ? row.lap_history : [],
    other_driver_lap_histories: Array.isArray(row.other_driver_lap_histories) ? row.other_driver_lap_histories : [],
    starting_fuel: numberValue(row.starting_fuel),
    stints: Array.isArray(row.stints) ? row.stints : [],
    results,
    category,
    session_type: row.session_type || category,
    season,
    race_story: raceStory,
  };
}

function normalizeRawPacket(data: any, season: number, fallbackCategory: string): UploadSession[] {
  const rows = Array.isArray(data) ? data : [data];
  let trackName = "Unknown";
  let sessionType: string | null = null;
  let createdAt: string | null = null;
  let playerName = "";
  let startingPosition: number | null = null;
  let finishingPosition: number | null = null;
  let stints: unknown[] = [];
  let lapHistory: unknown[] = [];
  let classification: unknown[] = [];
  let tyreHistory: any[] = [];

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    trackName = row["session-info"]?.["track-id"] || trackName;
    sessionType = row["session-info"]?.["session-type"] || sessionType;
    if (Array.isArray(row["classification-data"]) && row["classification-data"].length) {
      classification = row["classification-data"];
    }
    if (Array.isArray(row["tyre-stint-history-v2"])) tyreHistory = row["tyre-stint-history-v2"];
    const timestamp = row.debug?.timestamp;
    if (timestamp && !createdAt) createdAt = timestamp;
  }

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const candidates = [row, ...(Array.isArray(row["participants"]) ? row["participants"] : [])];
    for (const candidate of candidates) {
      if (candidate?.["is-player"] === true || String(candidate?.["is-player"]).toLowerCase() === "true") {
        playerName = normalizeDriver(candidate["driver-name"] || candidate.name);
      }
    }
  }

  if (!playerName) throw new Error("No player driver found (is-player: true).");
  const playerTyre = tyreHistory.find((entry: any) => normalizeDriver(entry.name) === playerName);
  stints = Array.isArray(playerTyre?.["tyre-stint-history"]) ? playerTyre["tyre-stint-history"] : [];

  const results = classification.map((entry: any) => {
    const final = entry["final-classification"] || {};
    return {
      name: normalizeDriver(entry["driver-name"] || entry.name),
      team: canonicalTeam(entry.team || entry["team-name"] || ""),
      position: numberValue(final.position ?? entry["track-position"] ?? entry.position),
      best_lap: final["best-lap-time-str"] || entry["best-lap-time-str"] || "N/A",
      q1: final["q1-time"] || entry["q1-time"] || "",
      q2: final["q2-time"] || entry["q2-time"] || "",
      q3: final["q3-time"] || entry["q3-time"] || "",
    };
  });
  const playerResult = results.find((entry: any) => entry.name === playerName);
  finishingPosition = numberValue(playerResult?.position);

  const positionHistoryRows = rows.flatMap((row: any) => Array.isArray(row["position-history"]) ? row["position-history"] : []);
  const playerHistory = positionHistoryRows.find((entry: any) => normalizeDriver(entry.name) === playerName);
  const positionHistory = Array.isArray(playerHistory?.["driver-position-history"])
    ? playerHistory["driver-position-history"].filter((entry: any) => Number(entry["lap-number"]) >= 0).map((entry: any) => ({ lap: entry["lap-number"], position: entry.position }))
    : [];
  if (!positionHistory.length && finishingPosition != null) {
    positionHistory.push({ lap: 0, position: playerResult?.position ?? finishingPosition });
  }
  startingPosition = positionHistory.find((entry: any) => entry.lap === 0)?.position ?? null;

  const overtakes = rows.flatMap((row: any) => Array.isArray(row["overtakes"]?.records) ? row["overtakes"].records : []);
  const raceStory = {
    position_history: positionHistory,
    starting_grid: [],
    classification: classification.map((entry: any) => {
      const final = entry["final-classification"] || {};
      return {
        name: normalizeDriver(entry["driver-name"] || entry.name),
        team: canonicalTeam(entry.team || entry["team-name"] || ""),
        position: numberValue(final.position ?? entry.position),
        laps: numberValue(final["num-laps"]),
        status: String(final.status || entry.status || "FINISHED").toUpperCase(),
      };
    }),
    overtakes_made: overtakes.filter((entry: any) => normalizeDriver(entry["overtaking-driver-name"]) === playerName).map((entry: any) => ({ lap: entry["overtaking-driver-lap"], opponent: entry["overtaken-driver-name"] })),
    overtakes_suffered: overtakes.filter((entry: any) => normalizeDriver(entry["overtaken-driver-name"]) === playerName).map((entry: any) => ({ lap: entry["overtaken-driver-lap"], opponent: entry["overtaking-driver-name"] })),
  };

  return [{
    driver_name: playerName,
    track_name: trackName,
    session_date: createdAt || new Date().toISOString(),
    starting_pos: startingPosition,
    finishing_pos: finishingPosition,
    lap_history: lapHistory,
    other_driver_lap_histories: [],
    starting_fuel: null,
    stints,
    results,
    category: fallbackCategory,
    session_type: sessionType,
    season,
    race_story: /race|sprint/i.test(fallbackCategory) ? raceStory : null,
  }];
}

export function processUploadJson(text: string, fileName: string, season: number): UploadSession[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    const objects: unknown[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        objects.push(JSON.parse(line));
      } catch {
        // Ignore malformed JSONL rows; keep the valid rows from the file.
      }
    }
    if (!objects.length) throw new Error("Couldn't read JSON - the file may be cut off or corrupted.");
    data = objects;
  }

  const fallbackCategory = inferCategory(fileName);
  if (isSummary(data)) return [normalizeSummary(data as Record<string, any>, season, fallbackCategory)];
  if (Array.isArray(data) && data.length && data.every(isSummary)) {
    return data.map((row) => normalizeSummary(row as Record<string, any>, season, fallbackCategory));
  }
  return normalizeRawPacket(data, season, fallbackCategory);
}
