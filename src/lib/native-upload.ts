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

function token(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function read(source: any, ...names: string[]): any {
  if (!source || typeof source !== "object") return undefined;
  const entries = Object.entries(source);
  for (const name of names) {
    const wanted = token(name);
    const match = entries.find(([key, value]) => token(key) === wanted && value !== undefined && value !== null);
    if (match) return match[1];
  }
  return undefined;
}

function numberAt(source: any, ...names: string[]): number | null {
  return numberValue(read(source, ...names));
}

function boolValue(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value > 0;
  return /^(true|yes|on|pitting|in.?pit)$/i.test(String(value ?? ""));
}

function entryName(entry: any): string {
  return normalizeDriver(read(entry, "name", "driver_name", "driver-name", "driver") || "");
}

function packetList(value: unknown): any[] {
  if (Array.isArray(value)) return value.filter((entry) => entry && typeof entry === "object");
  if (!value || typeof value !== "object") return [];
  const nested = read(value, "records", "entries", "drivers", "data", "history");
  if (Array.isArray(nested)) return nested.filter((entry) => entry && typeof entry === "object");
  return [value];
}

function packets(rows: any[], ...keys: string[]): any[] {
  return rows.flatMap((row) => keys.flatMap((key) => packetList(row?.[key])));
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
      tyre: entry.tyre || entry.compound || entry.tyre_compound,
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

function formatLapTime(ms: number | null): string | null {
  if (ms == null || ms <= 0) return null;
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = Math.round(ms % 1000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function formatSector(ms: number | null): string | null {
  if (ms == null || ms <= 0) return null;
  return (ms / 1000).toFixed(3);
}

function energyAt(source: any, jouleNames: string[], megajouleNames: string[] = []): number | null {
  const joules = numberAt(source, ...jouleNames);
  if (joules != null) return joules;
  const megajoules = numberAt(source, ...megajouleNames);
  return megajoules == null ? null : megajoules * 1e6;
}

function tyreWear(damage: any): Record<string, number> {
  const wear = read(damage, "tyres-wear", "tyre-wear", "tyre_wear", "tyresWear") ?? {};
  const corner = (cornerName: string, index: number, ...aliases: string[]) => {
    const value = Array.isArray(wear)
      ? wear[index]
      : read(wear, cornerName, cornerName.toLowerCase(), ...aliases) ?? read(damage, `${cornerName}-tyre-wear`, `${cornerName}_tyre_wear`);
    return numberValue(value) ?? 0;
  };
  return {
    FL: corner("FL", 0, "front-left", "front_left"),
    FR: corner("FR", 1, "front-right", "front_right"),
    RL: corner("RL", 2, "rear-left", "rear_left"),
    RR: corner("RR", 3, "rear-right", "rear_right"),
  };
}

function normalizedDamage(damage: any): Record<string, number | boolean> {
  const numberField = (...names: string[]) => numberAt(damage, ...names) ?? 0;
  return {
    fl_wing: numberField("front-left-wing-damage", "fl_wing"),
    fr_wing: numberField("front-right-wing-damage", "fr_wing"),
    rear_wing: numberField("rear-wing-damage", "rear_wing"),
    floor: numberField("floor-damage", "floor"),
    diffuser: numberField("diffuser-damage", "diffuser"),
    sidepod: numberField("sidepod-damage", "sidepod"),
    gearbox: numberField("gearbox-damage", "gearbox"),
    engine: numberField("engine-damage", "engine"),
    drs_fault: boolValue(read(damage, "drs-fault", "drs_fault")),
    ers_fault: boolValue(read(damage, "ers-fault", "ers_fault")),
  };
}

function normalizeEvent(event: any): any {
  const driver = entryName(event) || normalizeDriver(read(event, "driver-name", "driver_name"));
  const rival = normalizeDriver(read(event, "other-driver-name", "rival", "overtaken-driver-name", "overtaking-driver-name"));
  const description = read(event, "description", "reason", "penalty", "warning", "event-type", "infringement-type", "penalty-type", "type");
  return {
    ...event,
    lap: numberAt(event, "lap", "lap-number", "current-lap-num", "current_lap_num", "overtaking-driver-lap", "overtaken-driver-lap"),
    time: read(event, "time", "timestamp", "session-time", "session_time") ?? null,
    driver: driver || undefined,
    rival: rival || undefined,
    description: description ? String(description) : rival ? `Incident with ${rival}` : undefined,
  };
}

function uniqueEvents(events: any[]): any[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = JSON.stringify(event);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeRawPacket(data: any, season: number, fallbackCategory: string): UploadSession[] {
  const rows = (Array.isArray(data) ? data : [data]).filter((row) => row && typeof row === "object");
  let trackName = "Unknown";
  let sessionType: string | null = null;
  let createdAt: string | null = null;
  let playerName = "";
  let playerCarIndex: number | null = null;
  let classification: any[] = [];
  let tyreHistory: any[] = [];

  const namesByCarIndex = new Map<number, string>();
  for (const row of rows) {
    trackName = read(row["session-info"], "track-id", "track_name") || trackName;
    sessionType = read(row["session-info"], "session-type", "session_type") || sessionType;
    if (Array.isArray(row["classification-data"]) && row["classification-data"].length) classification = row["classification-data"];
    if (Array.isArray(row["tyre-stint-history-v2"])) tyreHistory = row["tyre-stint-history-v2"];
    const timestamp = row.debug?.timestamp;
    if (timestamp && !createdAt) createdAt = timestamp;

    const candidates = [row, ...(Array.isArray(row.participants) ? row.participants : [])];
    for (const candidate of candidates) {
      const name = entryName(candidate);
      const carIndex = numberAt(candidate, "car-index", "car_index", "carIndex", "index");
      if (name && carIndex != null) namesByCarIndex.set(carIndex, name);
      if (candidate?.["is-player"] === true || String(candidate?.["is-player"]).toLowerCase() === "true") {
        playerName = name || playerName;
        playerCarIndex = carIndex;
      }
    }
  }

  if (!playerName) throw new Error("No player driver found (is-player: true).");
  if (playerCarIndex != null) namesByCarIndex.set(playerCarIndex, playerName);

  const identityOf = (packet: any, fallbackToPlayer = false): string => {
    const direct = entryName(packet);
    if (direct) return direct;
    const carIndex = numberAt(packet, "car-index", "car_index", "carIndex", "participant-index", "participant_index");
    if (carIndex != null && namesByCarIndex.has(carIndex)) return namesByCarIndex.get(carIndex)!;
    return fallbackToPlayer ? playerName : "";
  };

  const results = classification.map((entry: any) => {
    const final = read(entry, "final-classification") || {};
    return {
      name: normalizeDriver(read(entry, "driver-name", "name")),
      team: canonicalTeam(read(entry, "team", "team-name") || ""),
      position: numberAt(final, "position") ?? numberAt(entry, "track-position", "position"),
      grid_position: numberAt(final, "grid-position", "grid_position") ?? numberAt(entry, "grid-position", "grid_position"),
      best_lap: read(final, "best-lap-time-str") || read(entry, "best-lap-time-str") || "N/A",
      best_lap_ms: numberAt(final, "best-lap-time-in-ms", "best-lap-time-ms") ?? numberAt(entry, "best-lap-time-in-ms", "best-lap-time-ms"),
      q1: read(final, "q1-time") || read(entry, "q1-time") || "",
      q2: read(final, "q2-time") || read(entry, "q2-time") || "",
      q3: read(final, "q3-time") || read(entry, "q3-time") || "",
      laps: numberAt(final, "num-laps", "laps"),
      points: numberAt(final, "points") ?? 0,
      status: String(read(final, "status", "result-status") || read(entry, "status", "result-status") || "FINISHED").toUpperCase(),
      is_player: read(entry, "is-player") === true || undefined,
    };
  });
  const playerResult = results.find((entry: any) => entry.name === playerName);
  const finishingPosition = numberValue(playerResult?.position);

  const positionsByDriver = new Map<string, Map<number, number>>();
  for (const entry of packets(rows, "position-history")) {
    const name = identityOf(entry);
    if (!name) continue;
    const positions = positionsByDriver.get(name) ?? new Map<number, number>();
    for (const point of packetList(read(entry, "driver-position-history", "position-history", "positions"))) {
      const lap = numberAt(point, "lap-number", "lap", "lap_number");
      const position = numberAt(point, "position", "track-position");
      if (lap != null && lap >= 0 && position != null) positions.set(lap, position);
    }
    positionsByDriver.set(name, positions);
  }

  const playerHistory = positionsByDriver.get(playerName) ?? new Map<number, number>();
  if (!playerHistory.size && finishingPosition != null) playerHistory.set(0, finishingPosition);
  positionsByDriver.set(playerName, playerHistory);
  const positionHistory = [...playerHistory.entries()].sort((a, b) => a[0] - b[0]).map(([lap, position]) => ({ lap, position }));
  const startingPosition = playerHistory.get(0) ?? null;

  const historyByDriver = new Map<string, Map<number, any>>();
  for (const entry of packets(rows, "session-history")) {
    const name = identityOf(entry, true);
    const history = historyByDriver.get(name) ?? new Map<number, any>();
    const lapRows = packetList(read(entry, "lap-history-data", "lap_history", "laps"));
    lapRows.forEach((lap, index) => {
      const lapNumber = numberAt(lap, "lap-number", "lap", "lap_num") ?? index + 1;
      if (lapNumber > 0) history.set(lapNumber, { ...(history.get(lapNumber) || {}), history: lap });
    });
    historyByDriver.set(name, history);
  }

  for (const entry of packets(rows, "per-lap-info")) {
    const name = identityOf(entry, true);
    const damage = read(entry, "car-damage-data", "car_damage_data", "damage") || {};
    const status = read(entry, "car-status-data", "car_status_data", "status") || {};
    const lapNumber = numberAt(entry, "lap-number", "lap", "lap_num") ?? numberAt(status, "current-lap-num", "lap-number") ?? numberAt(damage, "current-lap-num", "lap-number");
    if (lapNumber == null || lapNumber <= 0) continue;
    const history = historyByDriver.get(name) ?? new Map<number, any>();
    const current = history.get(lapNumber) || {};
    const previousInfo = current.info || {};
    history.set(lapNumber, {
      ...current,
      info: {
        ...previousInfo,
        ...entry,
        "car-damage-data": { ...(previousInfo["car-damage-data"] || {}), ...damage },
        "car-status-data": { ...(previousInfo["car-status-data"] || {}), ...status },
        "ers-stats": { ...(previousInfo["ers-stats"] || {}), ...(read(entry, "ers-stats", "ers_stats", "ers") || {}) },
      },
    });
    historyByDriver.set(name, history);
  }

  const lapsForDriver = (name: string): any[] => {
    const history = historyByDriver.get(name) ?? new Map<number, any>();
    const laps = [...history.entries()].sort((a, b) => a[0] - b[0]).map(([lapNumber, sources]) => {
      const rawLap = sources.history || {};
      const info = sources.info || {};
      const damage = read(info, "car-damage-data", "damage") || {};
      const status = read(info, "car-status-data", "status") || {};
      const ers = read(info, "ers-stats", "ers") || {};
      const lapTimeMs = numberAt(rawLap, "lap-time-in-ms", "lap_time_in_ms", "lap-time-ms", "lap_time_ms", "ms");
      const sector1Ms = numberAt(rawLap, "sector1-time-in-ms", "sector-1-time-in-ms", "sector1_ms", "sector_1_ms");
      const sector2Ms = numberAt(rawLap, "sector2-time-in-ms", "sector-2-time-in-ms", "sector2_ms", "sector_2_ms");
      const sector3Ms = numberAt(rawLap, "sector3-time-in-ms", "sector-3-time-in-ms", "sector3_ms", "sector_3_ms");
      const pitStatus = numberAt(info, "pit-status", "pit_status") ?? numberAt(status, "pit-status", "pit_status") ?? (boolValue(read(info, "pit", "in-pit", "pit_stop")) ? 1 : 0);
      const position = numberAt(info, "track-position", "position") ?? numberAt(status, "track-position", "position") ?? positionsByDriver.get(name)?.get(lapNumber) ?? null;
      return {
        lap: lapNumber,
        pit_status: pitStatus,
        sc_status: numberAt(info, "sc-status", "sc_status", "safety-car-status") ?? numberAt(status, "sc-status", "safety-car-status") ?? 0,
        lap_time_ms: lapTimeMs,
        lap_time: read(rawLap, "lap-time-str", "lap_time", "lap_time_str") || formatLapTime(lapTimeMs),
        s1: formatSector(sector1Ms),
        s2: formatSector(sector2Ms),
        s3: formatSector(sector3Ms),
        sector1_ms: sector1Ms,
        sector2_ms: sector2Ms,
        sector3_ms: sector3Ms,
        position,
        current_tyre_compound: read(status, "visual-tyre-compound", "actual-tyre-compound", "tyre-compound") ?? read(info, "current-tyre-compound", "tyre-compound") ?? null,
        fuel_kg: numberAt(status, "fuel-in-tank", "fuel-remaining", "fuel_kg", "fuel") ?? numberAt(info, "fuel-kg", "fuel-remaining", "fuel"),
        fuel_used: numberAt(status, "fuel-used", "fuel-consumption") ?? numberAt(info, "fuel-used", "fuel-consumption", "fuel-used-this-lap"),
        tyre_wear: tyreWear(damage),
        damage: normalizedDamage(damage),
        ers_deployed_j: energyAt(ers, ["ers-deployed-j", "ers-deployed", "energy-deployed", "mguk-deployed"], ["ers-deployed-mj", "energy-deployed-mj"]) ?? energyAt(info, ["ers-deployed-j", "ers-deployed"], ["ers-deployed-mj"]),
        ers_remaining_j: energyAt(ers, ["ers-store-energy", "ers-remaining-j", "energy-store", "battery-energy"], ["ers-remaining-mj", "battery-mj"]) ?? energyAt(info, ["ers-remaining-j", "ers-store-energy"], ["ers-remaining-mj"]),
        ers_harvested_j: energyAt(ers, ["ers-harvested-j", "energy-harvested", "total-harvested"], ["ers-harvested-mj", "energy-harvested-mj"]) ?? energyAt(info, ["ers-harvested-j", "energy-harvested"], ["ers-harvested-mj"]),
        ers_harvested_mguk_j: energyAt(ers, ["mguk-harvested", "mgu-k-harvested", "energy-harvested-mguk"], ["mguk-harvested-mj"]),
        ers_harvested_mguh_j: energyAt(ers, ["mguh-harvested", "mgu-h-harvested", "energy-harvested-mguh"], ["mguh-harvested-mj"]),
      };
    });
    laps.forEach((lap, index) => {
      if (lap.fuel_used != null || index === 0) return;
      const previousFuel = laps[index - 1]?.fuel_kg;
      if (previousFuel != null && lap.fuel_kg != null && previousFuel >= lap.fuel_kg) lap.fuel_used = previousFuel - lap.fuel_kg;
    });
    return laps;
  };

  const playerLaps = lapsForDriver(playerName);
  const otherDriverLapHistories = [...historyByDriver.keys()]
    .filter((name) => name && name !== playerName)
    .map((name) => ({
      name,
      team: canonicalTeam(results.find((entry: any) => entry.name === name)?.team || ""),
      lap_history: lapsForDriver(name),
    }))
    .filter((driver) => driver.lap_history.length > 0);

  const playerTyre = tyreHistory.find((entry: any) => identityOf(entry) === playerName);
  const stints = packetList(read(playerTyre, "tyre-stint-history", "stints")).map((stint: any) => {
    const tyreSet = read(stint, "tyre-set-data") || {};
    return {
      ...stint,
      start_lap: numberAt(stint, "start-lap", "start_lap", "startLap"),
      end_lap: numberAt(stint, "end-lap", "end_lap", "endLap"),
      compound: read(tyreSet, "visual-tyre-compound", "actual-tyre-compound") ?? read(stint, "compound", "tyre") ?? null,
    };
  });

  const startingGrid = [...positionsByDriver.entries()].flatMap(([name, positions]) => {
    const position = positions.get(0);
    if (position == null) return [];
    const result = results.find((entry: any) => entry.name === name);
    return [{ position, name, team: canonicalTeam(result?.team || ""), tyre: lapsForDriver(name)[0]?.current_tyre_compound ?? null }];
  }).sort((a, b) => a.position - b.position);

  const overtakes = packets(rows, "overtakes");
  const warnings = uniqueEvents(packets(rows, "warnings", "track-limit-warnings", "track_limit_warnings").map(normalizeEvent));
  const penalties = uniqueEvents(packets(rows, "penalties", "penalty-history").map(normalizeEvent));
  const collisions = uniqueEvents(packets(rows, "collisions", "contacts", "incidents").map(normalizeEvent));
  const raceStory = {
    player_name: playerName,
    player_team: playerResult?.team || "",
    position_history: positionHistory,
    starting_grid: startingGrid,
    classification: results.map((entry) => ({ ...entry, is_dnf: Boolean(entry.status && !/FINISHED|ACTIVE/.test(entry.status)) })),
    overtakes_made: overtakes.filter((entry: any) => normalizeDriver(read(entry, "overtaking-driver-name")) === playerName).map((entry: any) => ({
      ...entry,
      lap: numberAt(entry, "overtaking-driver-lap", "lap"),
      time: read(entry, "time", "timestamp", "session-time", "session_time") ?? null,
      opponent: normalizeDriver(read(entry, "overtaken-driver-name")),
    })),
    overtakes_suffered: overtakes.filter((entry: any) => normalizeDriver(read(entry, "overtaken-driver-name")) === playerName).map((entry: any) => ({
      ...entry,
      lap: numberAt(entry, "overtaken-driver-lap", "lap"),
      time: read(entry, "time", "timestamp", "session-time", "session_time") ?? null,
      opponent: normalizeDriver(read(entry, "overtaking-driver-name")),
    })), 
    warnings,
    penalties,
    collisions,
  };

  const explicitStartingFuel = rows.map((row) => numberAt(row, "starting-fuel", "starting_fuel") ?? numberAt(row["session-info"], "starting-fuel", "starting_fuel")).find((value) => value != null) ?? null;
  const firstLap = playerLaps[0];
  const startingFuel = explicitStartingFuel ?? (firstLap?.fuel_kg != null && firstLap?.fuel_used != null ? firstLap.fuel_kg + firstLap.fuel_used : null);

  return [{
    driver_name: playerName,
    track_name: String(trackName),
    session_date: createdAt || new Date().toISOString(),
    starting_pos: startingPosition,
    finishing_pos: finishingPosition,
    lap_history: playerLaps,
    other_driver_lap_histories: otherDriverLapHistories,
    starting_fuel: startingFuel,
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
