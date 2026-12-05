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
});
