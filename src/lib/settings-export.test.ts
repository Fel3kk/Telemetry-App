import { beforeEach, describe, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";

const db = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  download: vi.fn(),
}));

vi.mock("./supabase", () => ({
  supabase: {
    auth: { getUser: db.getUser },
    from: db.from,
    storage: { from: () => ({ download: db.download }) },
  },
}));

import { createAccountBackup } from "./settings-export";

type ExportQuery = {
  select: () => ExportQuery;
  eq: (column: string, value: string) => ExportQuery;
  range: (start: number, end: number) => Promise<{ data: Record<string, unknown>[]; error: null }>;
};

describe("account data exports", () => {
  let queries: { table: string; filters: [string, string][] }[];

  beforeEach(() => {
    vi.resetAllMocks();
    queries = [];
    db.getUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    db.from.mockImplementation((table: string) => {
      const filters: [string, string][] = [];
      const query: ExportQuery = {
        select: () => query,
        eq: (column, value) => {
          filters.push([column, value]);
          return query;
        },
        range: async () => {
          queries.push({ table, filters });
          return {
            data:
              table === "telemetry_sessions"
                ? [{ id: "session-1", career_slot: "team-2" }]
                : table === "career_slot_names"
                  ? [{ slot_id: "team-2", name: "My season" }]
                  : table === "telemetry_channel_archives"
                    ? [
                        {
                          session_id: "session-1",
                          object_path: "owner-1/session-1/archive.pngt",
                          player_object_path: "owner-1/session-1/archive-player.pngt",
                        },
                        {
                          session_id: "session-2",
                          object_path: "owner-1/session-2/archive.pngt",
                        },
                      ]
                    : [],
            error: null,
          };
        },
      };
      return query;
    });
  });

  it("creates a valid career ZIP with only that career's sessions and name", async () => {
    db.download.mockResolvedValue({
      data: new Blob([new Uint8Array([1, 2, 3])]),
      error: null,
    });
    const archive = unzipSync(await createAccountBackup({ type: "career", careerSlot: "team-2" }));
    const sessionRows = JSON.parse(strFromU8(archive["database/telemetry_sessions.json"]));
    const nameRows = JSON.parse(strFromU8(archive["database/career_slot_names.json"]));
    const channelArchiveRows = JSON.parse(
      strFromU8(archive["database/telemetry_channel_archives.json"]),
    );

    expect(sessionRows).toEqual([{ id: "session-1", career_slot: "team-2" }]);
    expect(nameRows).toEqual([{ slot_id: "team-2", name: "My season" }]);
    expect(channelArchiveRows).toEqual([
      {
        session_id: "session-1",
        object_path: "owner-1/session-1/archive.pngt",
        player_object_path: "owner-1/session-1/archive-player.pngt",
      },
    ]);
    expect(Object.keys(archive)).toContain(
      "storage/telemetry-channel-archives/owner-1/session-1/archive.pngt",
    );
    expect(Object.keys(archive)).toContain(
      "storage/telemetry-channel-archives/owner-1/session-1/archive-player.pngt",
    );
    expect(db.download).toHaveBeenCalledTimes(2);
    expect(db.download).toHaveBeenCalledWith("owner-1/session-1/archive.pngt");
    expect(db.download).toHaveBeenCalledWith("owner-1/session-1/archive-player.pngt");
    expect(Object.keys(archive)).toEqual(
      expect.arrayContaining([
        "database/telemetry_sessions.json",
        "database/career_slot_names.json",
        "database/telemetry_channel_archives.json",
        "manifest.json",
      ]),
    );
    expect(Object.keys(archive)).toHaveLength(6);
    expect(queries).toEqual([
      {
        table: "telemetry_sessions",
        filters: [
          ["user_id", "owner-1"],
          ["career_slot", "team-2"],
        ],
      },
      {
        table: "career_slot_names",
        filters: [
          ["user_id", "owner-1"],
          ["slot_id", "team-2"],
        ],
      },
      {
        table: "telemetry_channel_archives",
        filters: [["user_id", "owner-1"]],
      },
    ]);
  });

  it("includes account-owned tables, profile photos, and telemetry archives in a full ZIP", async () => {
    db.from.mockImplementation((table: string) => {
      const query: ExportQuery = {
        select: () => query,
        eq: () => query,
        range: async () => ({
          data:
            table === "user_profile_photos"
              ? [{ object_path: "owner-1/driver/pilot.webp" }]
              : table === "telemetry_channel_archives"
                ? [
                    {
                      object_path: "owner-1/session-1/archive.pngt",
                      player_object_path: "owner-1/session-1/archive-player.pngt",
                      session_id: "session-1",
                    },
                  ]
                : [],
          error: null,
        }),
      };
      return query;
    });
    db.download.mockResolvedValue({
      data: new Blob([new Uint8Array([1, 2, 3])]),
      error: null,
    });

    const archive = unzipSync(await createAccountBackup({ type: "all" }));

    expect(Object.keys(archive)).toContain("database/tyre_strategies.json");
    expect(Object.keys(archive)).toContain("storage/profile-photos/owner-1/driver/pilot.webp");
    expect(Object.keys(archive)).toContain(
      "storage/telemetry-channel-archives/owner-1/session-1/archive.pngt",
    );
    expect(Object.keys(archive)).toContain(
      "storage/telemetry-channel-archives/owner-1/session-1/archive-player.pngt",
    );
    expect([...archive["storage/profile-photos/owner-1/driver/pilot.webp"]]).toEqual([1, 2, 3]);
    const storedChannels =
      archive["storage/telemetry-channel-archives/owner-1/session-1/archive.pngt"];
    expect(Array.from(storedChannels)).toEqual([1, 2, 3]);
    expect(db.from.mock.calls.map(([table]) => table)).toEqual([
      "telemetry_sessions",
      "career_slot_names",
      "user_track_data",
      "tyre_strategies",
      "track_notes",
      "user_profile_photos",
      "telemetry_channel_archives",
    ]);
    expect(db.download).toHaveBeenCalledWith("owner-1/driver/pilot.webp");
    expect(db.download).toHaveBeenCalledWith("owner-1/session-1/archive.pngt");
    expect(db.download).toHaveBeenCalledWith("owner-1/session-1/archive-player.pngt");
  });
});
