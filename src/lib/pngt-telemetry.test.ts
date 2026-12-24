import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import { decodePngtLap, readPngtArchive, retainPlayerOnlyPngtArchive } from "./pngt-telemetry";

function npy(dtype: "<i2" | "|i1" | "<i4", values: number[]) {
  const itemBytes = dtype === "|i1" ? 1 : dtype === "<i2" ? 2 : 4;
  const bytes = new Uint8Array(values.length * itemBytes);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => {
    if (dtype === "|i1") view.setInt8(index, value);
    else if (dtype === "<i2") view.setInt16(index * itemBytes, value, true);
    else view.setInt32(index * itemBytes, value, true);
  });

  const prefix = new Uint8Array([0x93, 78, 85, 77, 80, 89, 1, 0]);
  const baseHeader = `{'descr': '${dtype}', 'fortran_order': False, 'shape': (${values.length},), }`;
  const padding = (16 - ((prefix.length + 2 + baseHeader.length + 1) % 16)) % 16;
  const header = new TextEncoder().encode(`${baseHeader}${" ".repeat(padding)}\n`);
  const headerLength = new Uint8Array(2);
  new DataView(headerLength.buffer).setUint16(0, header.length, true);
  const result = new Uint8Array(prefix.length + 2 + header.length + bytes.length);
  result.set(prefix);
  result.set(headerLength, prefix.length);
  result.set(header, prefix.length + 2);
  result.set(bytes, prefix.length + 2 + header.length);
  return result;
}

function fixture() {
  const manifest = {
    mandatory_channels: {
      lap_time_ms: { encoding: { scale: 1, order: 1 } },
      lap_distance: { encoding: { scale: 1, order: 2 } },
    },
    sensors: {
      throttle: { encoding: { scale: 0.1, order: 1 } },
      brake: { encoding: { scale: 0.1, order: 1 } },
      speed: { encoding: { scale: 1, order: 1 } },
      steering: { encoding: { scale: 0.01, order: 1 } },
      gear: { encoding: { scale: 1, order: 0 } },
      "ers.deploy_mode": { encoding: { scale: 1, order: 0 } },
      "ers.store_energy": { encoding: { scale: 0.001, order: 1 } },
    },
  };
  const lapFiles = Object.fromEntries(
    [
      ["lap_time_ms", "<i2", [0, 100, 100]],
      ["lap_distance", "<i2", [1, 0, 0]],
      ["throttle", "<i2", [0, 500, -200]],
      ["brake", "<i2", [0, 0, 1000]],
      ["speed", "|i1", [100, 10, -20]],
      ["steering", "<i2", [0, 100, -200]],
      ["gear", "|i1", [2, 3, 3]],
      ["ers.deploy_mode", "|i1", [0, 2, 2]],
      ["ers.store_energy", "<i4", [50000, -5000, -5000]],
    ].map(([name, dtype, values]) => [
      `${String(name)}.npy`,
      npy(dtype as "<i2" | "|i1" | "<i4", values as number[]),
    ]),
  );
  const lap = zipSync(lapFiles);
  return zipSync({
    "header.json": new TextEncoder().encode(
      JSON.stringify({ format: "pngt", version: 2, contents: {} }),
    ),
    "manifest.json": new TextEncoder().encode(JSON.stringify(manifest)),
    "session.json": new TextEncoder().encode(
      JSON.stringify({
        session_uid: 123,
        session_name: "Race",
        track: { name: "Brazil" },
        track_length_m: 4294,
        player_index: 0,
        laps: {
          count: 2,
          session_best: { driver_index: 1, lap_number: 1, lap_time_ms: 250 },
        },
      }),
    ),
    "drivers.json": new TextEncoder().encode(
      JSON.stringify({
        drivers: [
          {
            driver_index: 0,
            name: "DRIVER",
            team: "Team",
            car_number: 1,
            is_telemetry_public: true,
          },
          {
            driver_index: 1,
            name: "AI DRIVER",
            team: "Other Team",
            car_number: 2,
            is_telemetry_public: true,
          },
        ],
      }),
    ),
    "drivers/00/laps.json": new TextEncoder().encode(
      JSON.stringify({
        laps: [
          {
            lap_number: 1,
            lap_time_ms: 300,
            valid: true,
            is_good: true,
            num_points: 3,
          },
        ],
      }),
    ),
    "drivers/00/lap_001.npz": lap,
    "drivers/01/laps.json": new TextEncoder().encode(
      JSON.stringify({
        laps: [
          {
            lap_number: 1,
            lap_time_ms: 250,
            valid: true,
            is_good: true,
            num_points: 3,
          },
        ],
      }),
    ),
    "drivers/01/lap_001.npz": lap,
  });
}

describe("PNGt telemetry decoding", () => {
  it("reads the archive and decodes plotted channels using manifest scales", () => {
    const archive = readPngtArchive(fixture());
    const lap = decodePngtLap(archive, 0, 1);

    expect(archive.sessionUid).toBe("123");
    expect(archive.trackName).toBe("Brazil");
    expect(lap.timeSeconds).toEqual([0, 0.1, 0.2]);
    expect(lap.lapDistanceM).toEqual([1, 2, 3]);
    expect(lap.throttle).toEqual([0, 50, 30]);
    expect(lap.brake).toEqual([0, 0, 100]);
    expect(lap.speed).toEqual([100, 110, 90]);
    expect(lap.steering).toEqual([0, 1, -1]);
    expect(lap.gear).toEqual([2, 3, 3]);
    expect(lap.ersMode).toEqual([0, 2, 2]);
    expect(lap.ersStorePercent).toEqual([50, 45, 40]);
  });

  it("keeps only the player driver and lap files in the saved detailed archive", () => {
    const archive = readPngtArchive(fixture());
    const saved = readPngtArchive(retainPlayerOnlyPngtArchive(archive));

    expect(saved.drivers.map((driver) => driver.driver_index)).toEqual([archive.playerIndex]);
    expect(Object.keys(saved.files).some((path) => path.startsWith("drivers/01/"))).toBe(false);
    expect(JSON.parse(new TextDecoder().decode(saved.files["session.json"]!)).laps).toEqual({
      count: 1,
      session_best: { driver_index: 0, lap_number: 1, lap_time_ms: 300 },
    });
    expect(decodePngtLap(saved, 0, 1).ersMode).toEqual([0, 2, 2]);
    expect(() => decodePngtLap(saved, 1, 1)).toThrow("not present");
  });

  it("rejects archives with an unsupported format", () => {
    const invalid = zipSync({
      "header.json": new TextEncoder().encode(JSON.stringify({ format: "other", version: 2 })),
    });

    expect(() => readPngtArchive(invalid)).toThrow("format is not supported");
  });

  it("rejects truncated ZIP end records with a readable error", () => {
    expect(() => readPngtArchive(new Uint8Array([0x50, 0x4b, 0x05, 0x06]))).toThrow(
      "not a valid ZIP archive",
    );
  });
});
