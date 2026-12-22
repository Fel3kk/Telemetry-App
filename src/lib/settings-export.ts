import { strToU8, zip } from "fflate";
import { supabase } from "./supabase";

type ExportScope = { type: "career"; careerSlot: string } | { type: "all" };

const OWNED_TABLES = [
  "telemetry_sessions",
  "career_slot_names",
  "user_track_data",
  "tyre_strategies",
  "track_notes",
  "user_profile_photos",
  "telemetry_channel_archives",
] as const;

async function fetchOwnedRows(
  table: (typeof OWNED_TABLES)[number],
  owner: string,
  careerSlot?: string,
) {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from(table).select("*").eq("user_id", owner);
    if (table === "telemetry_sessions" && careerSlot) {
      query = query.eq("career_slot", careerSlot);
    }
    if (table === "career_slot_names" && careerSlot) {
      query = query.eq("slot_id", careerSlot);
    }
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Could not export ${table}: ${error.message}`);
    rows.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < pageSize) return rows;
  }
}

function jsonFile(value: unknown) {
  return strToU8(`${JSON.stringify(value, null, 2)}\n`);
}

function safeArchivePath(path: string) {
  if (!path || path.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("A stored file has an invalid storage path.");
  }
  return path;
}

export async function createAccountBackup(scope: ExportScope): Promise<Uint8Array> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) throw new Error(`Could not verify your account: ${userError.message}`);
  const owner = userData.user?.id;
  if (!owner) throw new Error("Sign in to export account data.");

  const tableNames =
    scope.type === "career"
      ? (["telemetry_sessions", "career_slot_names", "telemetry_channel_archives"] as const)
      : OWNED_TABLES;
  const fetchedTables = await Promise.all(
    tableNames.map(
      async (table) =>
        [
          table,
          await fetchOwnedRows(
            table,
            owner,
            scope.type === "career" ? scope.careerSlot : undefined,
          ),
        ] as const,
    ),
  );
  const careerSessionIds =
    scope.type === "career"
      ? new Set(
          (fetchedTables.find(([table]) => table === "telemetry_sessions")?.[1] ?? []).map(
            (session) => String(session.id),
          ),
        )
      : null;
  const tables =
    careerSessionIds === null
      ? fetchedTables
      : fetchedTables.map(([table, rows]) =>
          table === "telemetry_channel_archives"
            ? ([table, rows.filter((row) => careerSessionIds.has(String(row.session_id)))] as const)
            : ([table, rows] as const),
        );
  const files: Record<string, Uint8Array> = {};
  for (const [table, rows] of tables) {
    files[`database/${table}.json`] = jsonFile(rows);
  }

  if (scope.type === "all") {
    const photos = tables.find(([table]) => table === "user_profile_photos")?.[1] ?? [];
    for (const photo of photos) {
      const path = safeArchivePath(String(photo.object_path ?? ""));
      const { data, error } = await supabase.storage.from("profile-photos").download(path);
      if (error) throw new Error(`Could not export profile photo ${path}: ${error.message}`);
      if (!data) throw new Error(`Could not export profile photo ${path}: no file was returned.`);
      files[`storage/profile-photos/${path}`] = new Uint8Array(await data.arrayBuffer());
    }
  }

  const telemetryArchives =
    tables.find(([table]) => table === "telemetry_channel_archives")?.[1] ?? [];
  for (const archive of telemetryArchives) {
    const paths = [archive.object_path, archive.player_object_path]
      .filter((path): path is string => typeof path === "string" && Boolean(path))
      .map(safeArchivePath);
    for (const path of paths) {
      const { data, error } = await supabase.storage
        .from("telemetry-channel-archives")
        .download(path);
      if (error) throw new Error(`Could not export detailed telemetry ${path}: ${error.message}`);
      if (!data)
        throw new Error(`Could not export detailed telemetry ${path}: no file was returned.`);
      files[`storage/telemetry-channel-archives/${path}`] = new Uint8Array(
        await data.arrayBuffer(),
      );
    }
  }

  files["manifest.json"] = jsonFile({
    format: "f1-telemetry-account-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    scope:
      scope.type === "career" ? { type: "career", careerSlot: scope.careerSlot } : { type: "all" },
    tables: Object.fromEntries(tables.map(([table, rows]) => [table, rows.length])),
    includesProfilePhotoFiles: scope.type === "all",
    includesTelemetryChannelArchives: true,
  });
  return new Promise((resolve, reject) => {
    zip(files, { level: 6 }, (error, archive) => {
      if (error) {
        reject(error);
      } else if (!archive) {
        reject(new Error("Could not create the ZIP archive."));
      } else {
        resolve(archive);
      }
    });
  });
}

export function downloadBackup(archive: Uint8Array, filename: string) {
  const buffer = new ArrayBuffer(archive.byteLength);
  new Uint8Array(buffer).set(archive);
  const blob = new Blob([buffer], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
