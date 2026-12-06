import { describe, expect, it } from "vitest";
import { adaptNativeLaps } from "./native-lap-telemetry";

describe("native lap graph adapter", () => {
  it("reads logger harvest aliases and never treats MJ as joules", () => {
    const [lap] = adaptNativeLaps([{ lap: 8, ers_deploy_mj: 3.5, "ers-stats": { "ers-harv-mguk-j": 1200000, "ers-harv-mguh-j": 800000 } }]);
    expect(lap).toMatchObject({ lap: 8, ersDeploy: 3.5, ersHarvest: 2 });
  });
  it("converts summary strings and joules without inventing missing values", () => {
    const [lap] = adaptNativeLaps([{
      lap: 4,
      lap_time: "01:30.250",
      s1: "28.125",
      s2: "33.500",
      s3: "28.625",
      fuel_kg: 40.5,
      ers_deployed_j: 3200000,
      tyre_wear: { FL: 12.5, FR: 13.5 },
    }]);
    expect(lap).toMatchObject({ lap: 4, lapTime: 90.25, s1: 28.125, s2: 33.5, s3: 28.625, fuel: 40.5, ersDeploy: 3.2, fl: 12.5, fr: 13.5 });
    expect(lap.rl).toBeNull();
    expect(lap.fuelUsed).toBeNull();
    expect(lap.ersHarvest).toBeNull();
  });

  it("supports native millisecond fields, per-corner wear and MGU harvest", () => {
    const [lap] = adaptNativeLaps([{
      "lap-number": 2,
      "lap-time-in-ms": 92500,
      "sector1-time-in-ms": 29000,
      damage: { "tyres-wear": [20, 21, 22, 23], "drs-fault": true },
      "car-status-data": { "fuel-in-tank": 38.25, "pit-status": 1 },
      "ers-stats": { "mguk-harvested": 800000, "mguh-harvested": 200000 },
    }]);
    expect(lap).toMatchObject({ lap: 2, lapTime: 92.5, s1: 29, fl: 20, fr: 21, rl: 22, rr: 23, fuel: 38.25, pitStatus: 1, ersHarvestMguk: 0.8, ersHarvestMguh: 0.2, ersHarvest: 1 });
    expect(lap.faults).toEqual(["drs_fault"]);
  });
});
