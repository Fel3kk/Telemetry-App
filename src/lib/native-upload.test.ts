import { describe, expect, it } from "vitest";
import { inferCategory, processUploadJson } from "./native-upload";

describe("native telemetry upload", () => {
  it("normalizes a race summary while preserving rich race data", () => {
    const [session] = processUploadJson(JSON.stringify({
      track_name: "Monaco",
      category: "Race",
      season: 4,
      driver_name: "Piotr Feledziak",
      finishing_position: 7,
      starting_position: 9,
      lap_history: [{ lap: 1, fuel_kg: 90 }],
      classification: [
        { name: "FELEDZIAK", team: "Aston Martin Aramco '26", position: 7, is_player: true, grid_position: 9 },
        { name: "ALONSO", team: "Aston Martin", position: 8, grid_position: 10 },
      ],
      race_story: {
        overtakes_made: [{ lap: 12, opponent: "ALONSO" }],
        collisions: [{ lap: 20, rival: "VERSTAPPEN", damage: 12 }],
      },
    }), "Race_Monaco.json", 4);

    expect(session.category).toBe("Race");
    expect(session.track_name).toBe("Monaco");
    expect(session.driver_name).toBe("FELEDZIAK");
    expect(session.results).toHaveLength(2);
    expect((session.race_story as any).collisions[0].lap).toBe(20);
  });

  it("infers session categories from filenames", () => {
    expect(inferCategory("Sprint_Shanghai.json")).toBe("Sprint");
    expect(inferCategory("Qualifying_Monaco.json")).toBe("Qualifying");
    expect(inferCategory("FP2_Zandvoort.json")).toBe("Practice");
  });

  it("accepts valid JSONL rows and rejects a file with no valid JSON", () => {
    const text = '{"track_name":"Bahrain","category":"Race","classification":[{"name":"FELEDZIAK","team":"Aston Martin","position":1,"is_player":true}]}\n';
    expect(processUploadJson(text, "Race_Bahrain.jsonl", 2)).toHaveLength(1);
    expect(() => processUploadJson("{not json}", "bad.json", 2)).toThrow(/Couldn't read JSON/);
  });

  it("retains player and rival lap telemetry from native logger packets", () => {
    const history = (name: string) => ({
      "driver-name": name,
      "lap-history-data": [{
        "lap-number": 1,
        "lap-time-in-ms": name === "FELEDZIAK" ? 90000 : 90250,
        "sector1-time-in-ms": 28000,
        "sector2-time-in-ms": 32000,
        "sector3-time-in-ms": name === "FELEDZIAK" ? 30000 : 30250,
      }],
    });
    const perLap = (name: string, carIndex: number) => ({
      "driver-name": name,
      "car-index": carIndex,
      "lap-number": 1,
      "car-damage-data": {
        "tyres-wear": [11, 12, 13, 14],
        "front-left-wing-damage": 12,
        "floor-damage": 4,
        "ers-fault": true,
      },
      "car-status-data": { "fuel-in-tank": 49.2, "pit-status": 0, "visual-tyre-compound": "Medium" },
      "ers-stats": {
        "ers-deployed-j": 3000000,
        "ers-store-energy": 1200000,
        "mguk-harvested": 900000,
        "mguh-harvested": 300000,
      },
      "fuel-used": 0.8,
      "track-position": carIndex + 1,
    });
    const [session] = processUploadJson(JSON.stringify([
      {
        "session-info": { "track-id": "silverstone", "session-type": "Race", "starting-fuel": 50 },
        participants: [
          { "driver-name": "FELEDZIAK", "car-index": 0, "is-player": true, "team-name": "Aston Martin" },
          { "driver-name": "ALONSO", "car-index": 1, "is-player": false, "team-name": "Aston Martin" },
        ],
      },
      { "session-history": [history("FELEDZIAK"), history("ALONSO")] },
      { "per-lap-info": [perLap("FELEDZIAK", 0), perLap("ALONSO", 1)] },
      {
        "position-history": [
          { name: "FELEDZIAK", "driver-position-history": [{ "lap-number": 0, position: 2 }, { "lap-number": 1, position: 1 }] },
          { name: "ALONSO", "driver-position-history": [{ "lap-number": 0, position: 1 }, { "lap-number": 1, position: 2 }] },
        ],
        "classification-data": [
          { "driver-name": "FELEDZIAK", "team-name": "Aston Martin", "final-classification": { position: 1, "num-laps": 1, status: "FINISHED" } },
          { "driver-name": "ALONSO", "team-name": "Aston Martin", "final-classification": { position: 2, "num-laps": 1, status: "FINISHED" } },
        ],
        warnings: { records: [{ "driver-name": "FELEDZIAK", "lap-number": 1, description: "Track limits warning" }] },
        penalties: { records: [{ "driver-name": "FELEDZIAK", "lap-number": 1, penalty: "5 second penalty" }] },
        collisions: { records: [{ "driver-name": "FELEDZIAK", "other-driver-name": "ALONSO", "lap-number": 1 }] },
      },
    ]), "Race_Silverstone.json", 1);

    expect(session.lap_history).toHaveLength(1);
    expect(session.lap_history[0]).toMatchObject({
      lap: 1,
      lap_time: "01:30.000",
      s1: "28.000",
      position: 1,
      fuel_kg: 49.2,
      fuel_used: 0.8,
      current_tyre_compound: "Medium",
      ers_deployed_j: 3000000,
      ers_remaining_j: 1200000,
      ers_harvested_mguk_j: 900000,
      ers_harvested_mguh_j: 300000,
      tyre_wear: { FL: 11, FR: 12, RL: 13, RR: 14 },
    });
    expect((session.lap_history[0] as any).damage).toMatchObject({ fl_wing: 12, floor: 4, ers_fault: true });
    expect(session.starting_fuel).toBe(50);
    expect(session.starting_pos).toBe(2);
    expect(session.other_driver_lap_histories).toHaveLength(1);
    expect(session.other_driver_lap_histories[0]).toMatchObject({ name: "ALONSO", team: "Aston Martin" });
    expect((session.other_driver_lap_histories[0] as any).lap_history[0]).toMatchObject({ lap_time: "01:30.250", position: 2, fuel_kg: 49.2 });
    expect(session.race_story).toMatchObject({
      starting_grid: [{ position: 1, name: "ALONSO", tyre: "Medium" }, { position: 2, name: "FELEDZIAK", tyre: "Medium" }],
      warnings: [{ lap: 1, description: "Track limits warning" }],
      penalties: [{ lap: 1, description: "5 second penalty" }],
      collisions: [{ lap: 1, rival: "ALONSO" }],
    });
  });
});
