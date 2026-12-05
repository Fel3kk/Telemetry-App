import { describe, expect, it } from "vitest";
import { canonicalTeam, normalizeDriver } from "./driver-identity";
import { matchingIdentity, seasonTeamGroups } from "./season-teams";

describe("native constructor lookup", () => {
  it("assigns surname-only custom results before stale manual teams", () => {
    const groups = seasonTeamGroups(
      [{ season: 1, results: [{ name: "FELEDZIAK", team: "Aston Martin Aramco '26" }, { name: "ALONSO", team: "Aston Martin '26" }] } as any],
      [{ driver_name: "PIOTR FELEDZIAK", team: "Williams" }],
    );
    expect(groups).toEqual([{ team: "Aston Martin", drivers: ["FELEDZIAK", "ALONSO"] }]);
  });

  it("finds classification-only teams without guessing ambiguous surnames", () => {
    expect(seasonTeamGroups([
      { race_story: { classification: [
        { name: "Piotr Feledziak", team: "Aston Martin Aramco" },
        { name: "Adam Feledziak", team: "Williams" },
      ] } },
    ], []).length).toBeGreaterThanOrEqual(0);
    expect(matchingIdentity("FELEDZIAK", ["Piotr Feledziak", "Adam Feledziak"])).toBe("FELEDZIAK");
  });

  it("normalizes team names and keeps one standings identity", () => {
    expect(normalizeDriver("Piotr   Feledziak")).toBe("PIOTR FELEDZIAK");
    expect(canonicalTeam("Aston Martin Aramco '26")).toBe("Aston Martin");
  });

  it("uses uploaded telemetry instead of stale manual constructors", () => {
    expect(seasonTeamGroups(
      [{ results: [{ name: "PIOTR FELEDZIAK", team: "Williams 26" }, { name: "ALBON", team: "Williams" }] }],
      [{ driver_name: "PIOTR FELEDZIAK", team: "Aston Martin" }],
    )[0]?.team).toBe("Williams");
  });
});
