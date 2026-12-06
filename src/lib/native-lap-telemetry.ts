export type NativeLapData = {
  lap: number;
  lapTime: number | null;
  s1: number | null;
  s2: number | null;
  s3: number | null;
  fl: number | null;
  fr: number | null;
  rl: number | null;
  rr: number | null;
  fuel: number | null;
  fuelUsed: number | null;
  ersHarvest: number | null;
  ersHarvestMguk: number | null;
  ersHarvestMguh: number | null;
  ersDeploy: number | null;
  ersRemaining: number | null;
  position: number | null;
  pitStatus: number;
  scStatus: number;
  faults: string[];
};

function token(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function read(source: any, ...names: string[]): any {
  if (!source || typeof source !== "object") return undefined;
  const entries = Object.entries(source);
  for (const name of names) {
    const match = entries.find(([key, value]) => token(key) === token(name) && value !== null && value !== undefined && value !== "");
    if (match) return match[1];
  }
  return undefined;
}

function numberValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
        return Number.isFinite(number) ? number : null;
}

function numberAt(source: any, ...names: string[]): number | null {
  return numberValue(read(source, ...names));
}

function parseClock(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  const text = String(value ?? "").trim();
  const match = text.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const seconds = (match[1] ? Number(match[1]) * 60 : 0) + Number(match[2]);
  return seconds > 0 ? seconds : null;
}

function timeAt(lap: any, millisecondNames: string[], secondNames: string[]): number | null {
  const ms = numberAt(lap, ...millisecondNames);
  if (ms != null && ms > 0) return ms / 1000;
  const raw = read(lap, ...secondNames);
  const seconds = parseClock(raw);
  if (seconds == null) return null;
  return typeof raw === "number" && seconds > 1000 ? seconds / 1000 : seconds;
}

function energyMj(source: any, jouleNames: string[], megajouleNames: string[]): number | null {
  const joules = numberAt(source, ...jouleNames);
  if (joules != null) return joules / 1e6;
  return numberAt(source, ...megajouleNames);
}

function wearAt(lap: any, damage: any, corner: "FL" | "FR" | "RL" | "RR", index: number): number | null {
  const wear = read(lap, "tyre_wear", "tyre-wear", "tyres-wear") ?? read(damage, "tyre_wear", "tyre-wear", "tyres-wear");
  const aliases = corner === "FL" ? ["front-left", "front_left"] : corner === "FR" ? ["front-right", "front_right"] : corner === "RL" ? ["rear-left", "rear_left"] : ["rear-right", "rear_right"];
  const value = Array.isArray(wear) ? wear[index] : read(wear, corner, corner.toLowerCase(), ...aliases);
  return numberValue(value ?? read(lap, `${corner.toLowerCase()}_wear`, `${corner}-wear`) ?? read(damage, `${corner}-tyre-wear`, `${corner}_tyre_wear`));
}

export function adaptNativeLaps(laps: unknown): NativeLapData[] {
  if (!Array.isArray(laps)) return [];
  return laps.flatMap((raw: any, index) => {
    if (!raw || typeof raw !== "object") return [];
    const lap = numberAt(raw, "lap", "lap-number", "lap_number") ?? index + 1;
    const damage = read(raw, "damage", "car-damage-data", "car_damage_data") ?? {};
    const status = read(raw, "car-status-data", "car_status_data", "status") ?? {};
    const ers = read(raw, "ers", "ers-stats", "ers_stats") ?? {};
    const mguk = energyMj(ers, ["ers_harvested_mguk_j", "ers-harv-mguk-j", "mguk-harvested", "energy-harvested-mguk"], ["ers_harvested_mguk_mj", "mguk-harvested-mj"])
      ?? energyMj(raw, ["ers_harvested_mguk_j", "mguk-harvested"], ["ers_harvested_mguk_mj", "mguk-harvested-mj"]);
    const mguh = energyMj(ers, ["ers_harvested_mguh_j", "ers-harv-mguh-j", "mguh-harvested", "energy-harvested-mguh"], ["ers_harvested_mguh_mj", "mguh-harvested-mj"])
      ?? energyMj(raw, ["ers_harvested_mguh_j", "mguh-harvested"], ["ers_harvested_mguh_mj", "mguh-harvested-mj"]);
    const totalHarvest = energyMj(ers, ["ers_harvested_j", "ers-harvested-j", "energy-harvested"], ["ers_harvest_mj", "ers-harvested-mj", "energy-harvested-mj"])
      ?? energyMj(raw, ["ers_harvested_j", "ers-harvested-j", "ers_harvest"], ["ers_harvest_mj", "ers-harvested-mj"])
      ?? (mguk != null || mguh != null ? (mguk ?? 0) + (mguh ?? 0) : null);
    const faults = ["drs_fault", "ers_fault", "engine_fault", "gearbox_fault"].filter((fault) => {
      const value = read(damage, fault, fault.replaceAll("_", "-")) ?? read(raw, fault);
      return value === true || Number(value) > 0;
    });
    const pitStatus = numberAt(raw, "pit_status", "pit-status") ?? numberAt(status, "pit-status", "pit_status") ?? (read(raw, "pit", "in_pit", "pit_stop") === true ? 1 : 0);
    return [{
      lap,
      lapTime: timeAt(raw, ["lap_time_ms", "lap-time-in-ms", "lap_time_in_ms", "ms"], ["lap_time", "lap_time_str", "lap-time-str"]),
      s1: timeAt(raw, ["sector1_ms", "sector_1_ms", "sector1-time-in-ms", "sector-1-time-in-ms"], ["s1", "sector1", "sector_1"]),
      s2: timeAt(raw, ["sector2_ms", "sector_2_ms", "sector2-time-in-ms", "sector-2-time-in-ms"], ["s2", "sector2", "sector_2"]),
      s3: timeAt(raw, ["sector3_ms", "sector_3_ms", "sector3-time-in-ms", "sector-3-time-in-ms"], ["s3", "sector3", "sector_3"]),
      fl: wearAt(raw, damage, "FL", 0),
      fr: wearAt(raw, damage, "FR", 1),
      rl: wearAt(raw, damage, "RL", 2),
      rr: wearAt(raw, damage, "RR", 3),
      fuel: numberAt(raw, "fuel_kg", "fuel", "fuel_remaining") ?? numberAt(status, "fuel-in-tank", "fuel-remaining", "fuel_kg"),
      fuelUsed: numberAt(raw, "fuel_used", "fuel_consumption", "fuel-used") ?? numberAt(status, "fuel-used", "fuel-consumption"),
      ersHarvest: totalHarvest,
      ersHarvestMguk: mguk,
      ersHarvestMguh: mguh,
      ersDeploy: energyMj(ers, ["ers_deployed_j", "ers-deployed-j", "ers-deployed", "energy-deployed"], ["ers_deployed_mj", "ers-deployed-mj"])
        ?? energyMj(raw, ["ers_deployed_j", "ers_deployed"], ["ers_deployed_mj", "ers_deploy_mj"]),
      ersRemaining: energyMj(ers, ["ers_remaining_j", "ers-store-energy", "battery-energy"], ["ers_remaining_mj", "battery-mj"])
        ?? energyMj(raw, ["ers_remaining_j", "ers-store-energy"], ["ers_remaining_mj"]),
      position: numberAt(raw, "position", "track-position") ?? numberAt(status, "track-position", "position"),
      pitStatus,
      scStatus: numberAt(raw, "sc_status", "sc-status", "safety-car-status") ?? numberAt(status, "sc-status", "safety-car-status") ?? 0,
      faults,
    }];
  }).sort((a, b) => a.lap - b.lap);
}
