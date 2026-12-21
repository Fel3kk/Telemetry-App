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
                  : [],
            error: null,
          };
        },
      };
      return query;
    });
  });

  it("creates a valid career ZIP with only that career's sessions and name", async () => {
    const archive = unzipSync(await createAccountBackup({ type: "career", careerSlot: "team-2" }));
    const sessionRows = JSON.parse(strFromU8(archive["database/telemetry_sessions.json"]));
    const nameRows = JSON.parse(strFromU8(archive["database/career_slot_names.json"]));

    expect(sessionRows).toEqual([{ id: "session-1", career_slot: "team-2" }]);
    expect(nameRows).toEqual([{ slot_id: "team-2", name: "My season" }]);
    expect(Object.keys(archive)).toEqual(
      expect.arrayContaining([
        "database/telemetry_sessions.json",
        "database/career_slot_names.json",
        "manifest.json",
      ]),
    );
    expect(Object.keys(archive)).toHaveLength(3);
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
    ]);
  });

  it("includes the account-owned tables and profile photo files in a full ZIP", async () => {
    db.from.mockImplementation((table: string) => {
      const query: ExportQuery = {
        select: () => query,
        eq: () => query,
        range: async () => ({
          data:
            table === "user_profile_photos" ? [{ object_path: "owner-1/driver/pilot.webp" }] : [],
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
    expect([...archive["storage/profile-photos/owner-1/driver/pilot.webp"]]).toEqual([1, 2, 3]);
    expect(db.from.mock.calls.map(([table]) => table)).toEqual([
      "telemetry_sessions",
      "career_slot_names",
      "user_track_data",
      "tyre_strategies",
      "track_notes",
      "user_profile_photos",
    ]);
    expect(db.download).toHaveBeenCalledWith("owner-1/driver/pilot.webp");
  });
});
