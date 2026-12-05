import { describe, expect, it } from "vitest";
import { matchingIdentity, seasonTeamGroups } from "./season-teams";

describe("native automatic teammate grouping", () => {
  it("assigns Piotr Feledziak to Aston from custom results without manual additions", () => {
    const groups = seasonTeamGroups([{ driver_name: "Piotr Feledziak", results: [{ name: "FELEDZIAK", team: "Aston Martin Aramco '26" }, { name: "ALONSO", team: "Aston Martin 26" }] }], []);
    expect(groups).toEqual([{ team: "Aston Martin", drivers: ["PIOTR FELEDZIAK", "ALONSO"] }]);
  });
  it("does not allow stale manual assignments to override uploaded constructors", () => {
    expect(seasonTeamGroups([{ results: [{ name: "FELEDZIAK", team: "Aston Martin" }, { name: "ALONSO", team: "Aston Martin" }] }], [{ driver_name: "FELEDZIAK", team: "Williams" }])[0]?.team).toBe("Aston Martin");
  });
  it("does not guess between drivers sharing a surname", () => {
    expect(matchingIdentity("FELEDZIAK", ["Piotr Feledziak", "Adam Feledziak"])).toBe("FELEDZIAK");
  });
  it("can infer teams from classification when result-only summaries omit them", () => {
    expect(seasonTeamGroups([{ race_story: { classification: [{ name: "FELEDZIAK", team: "Aston Martin Aramco" }, { name: "ALONSO", team: "Aston Martin" }] } }], [])).toHaveLength(1);
  });
});