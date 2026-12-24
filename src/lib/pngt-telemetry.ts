import { unzipSync, zipSync } from "fflate";

type JsonRecord = Record<string, unknown>;
const MAX_EXPANDED_ARCHIVE_BYTES = 128 * 1024 * 1024;
const MAX_EXPANDED_LAP_BYTES = 16 * 1024 * 1024;

export type PngtLap = {
  lap_number: number;
  lap_time_ms: number;
  valid: boolean;
  is_good: boolean;
  num_points: number;
};

export type PngtDriver = {
  driver_index: number;
  name: string;
  team: string;
  car_number: number | null;
  is_telemetry_public: boolean;
  laps: PngtLap[];
};

export type PngtArchive = {
  files: Record<string, Uint8Array>;
  sessionUid: string;
  sessionName: string;
  trackName: string;
  trackLengthM: number;
  playerIndex: number;
  drivers: PngtDriver[];
  manifest: JsonRecord;
};

export type PngtLapTelemetry = {
  timeSeconds: number[];
  lapDistanceM?: number[];
  throttle: number[];
  brake: number[];
  speed: number[];
  steering: number[];
  gear: number[];
  ersMode: number[];
  ersStorePercent: number[];
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonFile(files: Record<string, Uint8Array>, path: string): JsonRecord {
  const contents = files[path];
  if (!contents) throw new Error(`The telemetry archive is missing ${path}.`);
  const parsed: unknown = JSON.parse(new TextDecoder().decode(contents));
  if (!isRecord(parsed)) throw new Error(`${path} must contain a JSON object.`);
  return parsed;
}

function finiteNumber(value: unknown, label: string): number {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`The telemetry archive has an invalid ${label}.`);
  return number;
}

function validateZipExpansion(input: Uint8Array, maxExpandedBytes: number, label: string) {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const firstPossibleEnd = Math.max(0, input.length - 65_557);
  let endOffset = -1;
  for (let offset = input.length - 22; offset >= firstPossibleEnd; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0 || endOffset + 22 > input.length) {
    throw new Error(`The ${label} is not a valid ZIP archive.`);
  }

  const entryCount = view.getUint16(endOffset + 10, true);
  const directorySize = view.getUint32(endOffset + 12, true);
  const directoryOffset = view.getUint32(endOffset + 16, true);
  const commentLength = view.getUint16(endOffset + 20, true);
  if (endOffset + 22 + commentLength > input.length) {
    throw new Error(`The ${label} has an invalid ZIP directory.`);
  }
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new Error(`ZIP64 ${label} files are not supported.`);
  }
  if (directoryOffset + directorySize > endOffset) {
    throw new Error(`The ${label} has an invalid ZIP directory.`);
  }

  let offset = directoryOffset;
  let expandedBytes = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > input.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error(`The ${label} has an invalid ZIP directory.`);
    }
    expandedBytes += view.getUint32(offset + 24, true);
    if (expandedBytes > maxExpandedBytes) {
      throw new Error(`The ${label} expands beyond the supported size limit.`);
    }
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
  if (offset > directoryOffset + directorySize) {
    throw new Error(`The ${label} has an invalid ZIP directory.`);
  }
}

export function readPngtArchive(input: Uint8Array): PngtArchive {
  validateZipExpansion(input, MAX_EXPANDED_ARCHIVE_BYTES, "telemetry archive");
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(input);
  } catch {
    throw new Error("This .pngt file is not a valid telemetry archive.");
  }

  const header = parseJsonFile(files, "header.json");
  if (header.format !== "pngt" || Number(header.version) !== 2) {
    throw new Error("This telemetry archive format is not supported.");
  }

  const session = parseJsonFile(files, "session.json");
  const manifest = parseJsonFile(files, "manifest.json");
  const driverData = parseJsonFile(files, "drivers.json");
  const track = isRecord(session.track) ? session.track : {};
  const rawDrivers = driverData.drivers;
  if (!Array.isArray(rawDrivers)) throw new Error("The telemetry archive has no driver list.");

  const drivers = rawDrivers.flatMap((raw): PngtDriver[] => {
    if (!isRecord(raw)) return [];
    const index = Number(raw.driver_index);
    if (!Number.isInteger(index) || index < 0) return [];
    const driverLaps = parseJsonFile(
      files,
      `drivers/${String(index).padStart(2, "0")}/laps.json`,
    ).laps;
    if (!Array.isArray(driverLaps)) return [];

    return [
      {
        driver_index: index,
        name: typeof raw.name === "string" ? raw.name : `Driver ${index + 1}`,
        team: typeof raw.team === "string" ? raw.team : "",
        car_number:
          typeof raw.car_number === "number" && Number.isFinite(raw.car_number)
            ? raw.car_number
            : null,
        is_telemetry_public: raw.is_telemetry_public === true,
        laps: driverLaps.flatMap((lap): PngtLap[] => {
          if (!isRecord(lap)) return [];
          const lapNumber = Number(lap.lap_number);
          const lapTime = Number(lap.lap_time_ms);
          const points = Number(lap.num_points);
          if (
            !Number.isInteger(lapNumber) ||
            lapNumber < 1 ||
            !Number.isFinite(lapTime) ||
            !Number.isInteger(points) ||
            points < 1
          ) {
            return [];
          }
          return [
            {
              lap_number: lapNumber,
              lap_time_ms: lapTime,
              valid: lap.valid === true,
              is_good: lap.is_good === true,
              num_points: points,
            },
          ];
        }),
      },
    ];
  });

  if (!drivers.length) throw new Error("The telemetry archive contains no readable drivers.");

  const playerIndex = finiteNumber(session.player_index, "player index");
  if (
    !Number.isInteger(playerIndex) ||
    !drivers.some((driver) => driver.driver_index === playerIndex)
  ) {
    throw new Error("The telemetry archive has an invalid player index.");
  }

  return {
    files,
    sessionUid: String(session.session_uid ?? ""),
    sessionName: typeof session.session_name === "string" ? session.session_name : "Session",
    trackName: typeof track.name === "string" ? track.name : "Unknown",
    trackLengthM: finiteNumber(session.track_length_m, "track length"),
    playerIndex,
    drivers,
    manifest,
  };
}

export function retainPlayerOnlyPngtArchive(archive: PngtArchive): Uint8Array {
  const driverData = parseJsonFile(archive.files, "drivers.json");
  const rawDrivers = driverData.drivers;
  const playerDriver = Array.isArray(rawDrivers)
    ? rawDrivers.find(
        (driver): driver is JsonRecord =>
          isRecord(driver) && Number(driver.driver_index) === archive.playerIndex,
      )
    : undefined;
  const playerLaps = archive.drivers.find(
    (driver) => driver.driver_index === archive.playerIndex,
  )?.laps;
  if (!isRecord(playerDriver) || !playerLaps) {
    throw new Error("The telemetry archive has no readable player data.");
  }

  const playerDirectory = `drivers/${String(archive.playerIndex).padStart(2, "0")}/`;
  const files = Object.fromEntries(
    Object.entries(archive.files).filter(
      ([path]) =>
        path === "drivers.json" || !path.startsWith("drivers/") || path.startsWith(playerDirectory),
    ),
  );
  files["drivers.json"] = new TextEncoder().encode(
    JSON.stringify({ ...driverData, drivers: [playerDriver] }),
  );

  const session = parseJsonFile(archive.files, "session.json");
  if (isRecord(session.laps)) {
    const bestLap = [...playerLaps]
      .filter((lap) => lap.valid)
      .sort((a, b) => a.lap_time_ms - b.lap_time_ms)[0];
    files["session.json"] = new TextEncoder().encode(
      JSON.stringify({
        ...session,
        laps: {
          ...session.laps,
          count: playerLaps.length,
          session_best: bestLap
            ? {
                driver_index: archive.playerIndex,
                lap_number: bestLap.lap_number,
                lap_time_ms: bestLap.lap_time_ms,
              }
            : null,
        },
      }),
    );
  }

  return zipSync(files);
}

function readNpy(input: Uint8Array) {
  if (
    input.length < 10 ||
    input[0] !== 0x93 ||
    new TextDecoder().decode(input.subarray(1, 6)) !== "NUMPY"
  ) {
    throw new Error("A telemetry channel has an invalid NPY header.");
  }

  const majorVersion = input[6]!;
  const headerLengthBytes = majorVersion === 1 ? 2 : 4;
  const headerLength =
    headerLengthBytes === 2
      ? new DataView(input.buffer, input.byteOffset + 8, 2).getUint16(0, true)
      : new DataView(input.buffer, input.byteOffset + 8, 4).getUint32(0, true);
  const headerStart = 8 + headerLengthBytes;
  const dataStart = headerStart + headerLength;
  if (dataStart > input.length) throw new Error("A telemetry channel has a truncated header.");

  const header = new TextDecoder().decode(input.subarray(headerStart, dataStart));
  const dtype = header.match(/['"]descr['"]\s*:\s*['"]([^'"]+)['"]/)?.[1];
  const fortranOrder = header.match(/['"]fortran_order['"]\s*:\s*(True|False)/)?.[1];
  const shapeText = header.match(/['"]shape['"]\s*:\s*\(([^)]*)\)/)?.[1];
  const length = shapeText ? Number(shapeText.split(",")[0]?.trim()) : NaN;
  if (!dtype || fortranOrder !== "False" || !Number.isInteger(length) || length < 0) {
    throw new Error("A telemetry channel has an unsupported NPY layout.");
  }

  const itemBytes = dtype === "|i1" ? 1 : dtype === "<i2" ? 2 : dtype === "<i4" ? 4 : 0;
  if (!itemBytes || dataStart + length * itemBytes > input.length) {
    throw new Error(`A telemetry channel uses unsupported numeric data (${dtype}).`);
  }

  const view = new DataView(input.buffer, input.byteOffset + dataStart, length * itemBytes);
  const values = Array.from({ length }, (_, index) => {
    if (dtype === "|i1") return view.getInt8(index);
    if (dtype === "<i2") return view.getInt16(index * 2, true);
    return view.getInt32(index * 4, true);
  });
  return values;
}

function decodeChannel(
  files: Record<string, Uint8Array>,
  manifest: JsonRecord,
  path: string,
  channel: string,
) {
  const file = files[path];
  if (!file) throw new Error(`The telemetry archive is missing the ${channel} channel.`);
  const channelData = readNpy(file);
  const channelGroups = [
    isRecord(manifest.mandatory_channels) ? manifest.mandatory_channels : {},
    isRecord(manifest.sensors) ? manifest.sensors : {},
  ];
  const metadata = channelGroups.map((group) => group[channel]).find(isRecord);
  const encoding = metadata && isRecord(metadata.encoding) ? metadata.encoding : null;
  if (!encoding)
    throw new Error(`The telemetry archive has no encoding information for ${channel}.`);

  const scale = finiteNumber(encoding.scale, `${channel} scale`);
  const order = finiteNumber(encoding.order, `${channel} encoding order`);
  if (order === 0) return channelData.map((value) => value * scale);
  if (order !== 1 && order !== 2) {
    throw new Error(`The ${channel} channel uses unsupported encoding order ${order}.`);
  }

  let previous = 0;
  let accumulated = 0;
  return channelData.map((value) => {
    previous += value;
    accumulated += previous;
    return (order === 1 ? previous : accumulated) * scale;
  });
}

export function decodePngtLap(
  archive: PngtArchive,
  driverIndex: number,
  lapNumber: number,
): PngtLapTelemetry {
  const driver = archive.drivers.find((entry) => entry.driver_index === driverIndex);
  if (!driver?.laps.some((lap) => lap.lap_number === lapNumber)) {
    throw new Error("The selected driver or lap is not present in this telemetry archive.");
  }

  const driverPath = `drivers/${String(driverIndex).padStart(2, "0")}`;
  const lapPath = `${driverPath}/lap_${String(lapNumber).padStart(3, "0")}.npz`;
  const compressedLap = archive.files[lapPath];
  if (!compressedLap) throw new Error(`The telemetry archive is missing lap ${lapNumber}.`);

  validateZipExpansion(compressedLap, MAX_EXPANDED_LAP_BYTES, `lap ${lapNumber} telemetry payload`);
  let channels: Record<string, Uint8Array>;
  try {
    channels = unzipSync(compressedLap);
  } catch {
    throw new Error(`Lap ${lapNumber} has an invalid telemetry payload.`);
  }

  const names = [
    "lap_time_ms",
    "throttle",
    "brake",
    "speed",
    "steering",
    "gear",
    "ers.deploy_mode",
    "ers.store_energy",
  ];
  const channelNames = channels["lap_distance.npy"] ? ["lap_distance", ...names] : names;
  const decoded = Object.fromEntries(
    channelNames.map((name) => [
      name,
      decodeChannel(channels, archive.manifest, `${name}.npy`, name),
    ]),
  ) as Record<string, number[]>;

  const sampleCount = decoded.lap_time_ms!.length;
  if (sampleCount !== driver.laps.find((lap) => lap.lap_number === lapNumber)?.num_points) {
    throw new Error(`Lap ${lapNumber} has an unexpected number of telemetry samples.`);
  }
  if (channelNames.some((name) => decoded[name]!.length !== sampleCount)) {
    throw new Error(`Lap ${lapNumber} has telemetry channels with mismatched sample counts.`);
  }

  return {
    timeSeconds: decoded.lap_time_ms!.map((value) => value / 1000),
    ...(decoded.lap_distance ? { lapDistanceM: decoded.lap_distance } : {}),
    throttle: decoded.throttle!,
    brake: decoded.brake!,
    speed: decoded.speed!,
    steering: decoded.steering!,
    gear: decoded.gear!,
    ersMode: decoded["ers.deploy_mode"]!,
    ersStorePercent: decoded["ers.store_energy"]!,
  };
}
