import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// Exercise the legacy analyzer's real lookup functions, not a separate copy.
const script = readFileSync(new URL("../components/f1/analyzer/engine.js", import.meta.url), "utf8");
const identity = readFileSync(new URL("../components/f1/analyzer/identity.js", import.meta.url), "utf8");
const lookupCode = script.slice(script.indexOf("function canonicalTeam(t)"), script.indexOf("// Sector times"));
function lookup() {
  const context = vm.createContext({
    currentSeason: 2,
    allSessions: [
      { season: 3, results: [{ name: "PIOTR FELEDZIAK", team: "Aston Martin 26" }] },
      { season: 2, results: [{ name: "PIOTR FELEDZIAK", team: "Williams 26" }] },
    ],
  });
  vm.runInContext(identity, context);
  vm.runInContext(lookupCode, context);
  return (expression: string) => vm.runInContext(expression, context);
}

describe("session constructor lookup", () => {
  it("automatically assigns surname-only custom results before stale manual teams", () => {
    const run = lookup();
    run(`allSessions = [{ season: 1, results: [{ name: "FELEDZIAK", team: "Aston Martin Aramco '26" }] }]`);
    expect(run(`teamForDriver({ "Piotr Feledziak": "Williams" }, "Piotr   Feledziak", 1)`)).toBe("Aston Martin");
  });
  it("finds classification-only teams and does not guess ambiguous surnames", () => {
    const run = lookup();
    run(`allSessions = [{ season: 1, race_story: { classification: [{ name: "Piotr Feledziak", team: "Aston Martin Aramco" }, { name: "Adam Feledziak", team: "Williams" }] } }]`);
    expect(run(`teamFromTelemetry("Piotr FELEDZIAK", 1)`)).toBe("Aston Martin");
    expect(run(`teamFromTelemetry("FELEDZIAK", 1)`)).toBe("");
  });
  it("uses one standings identity for a full player name and surname results", () => {
    const run = lookup();
    run(`allSessions = [{ season: 1, driver_name: "Piotr Feledziak", results: [{ name: "FELEDZIAK", team: "Aston Martin" }] }]`);
    expect(run(`standingsDriverName("FELEDZIAK", 1)`)).toBe("PIOTR FELEDZIAK");
  });
  it("normalizes team-name in custom summaries without losing detailed telemetry", () => {
    const context = vm.createContext({});
    vm.runInContext(identity + lookupCode, context);
    const normalizer = script.slice(script.indexOf("function normalizeSessionSummary(o)"), script.indexOf("function buildDriverLapHistory("));
    vm.runInContext(normalizer, context);
    const summary = vm.runInContext(`normalizeSessionSummary({ track_name: "Shanghai", driver_name: "Piotr Feledziak", category: "Race", classification: [{ name: "FELEDZIAK", team: "Aston Martin Aramco", is_player: true, position: 7 }], results: [{ "driver-name": "FELEDZIAK", position: 7, best_lap: "1:32.000" }, { name: "ALONSO", "team-name": "Aston Martin '26" }], lap_history: [{ lap: 1, fuel_kg: 32 }], other_driver_lap_histories: [{ name: "ALONSO", lap_history: [{ lap: 1, fuel_kg: 33 }] }] })`, context);
    expect(summary.results[0].team).toBe("Aston Martin");
    expect(summary.results[1].team).toBe("Aston Martin");
    expect(summary.lap_history[0].fuel_kg).toBe(32);
    expect(summary.other_driver_lap_histories[0].lap_history[0].fuel_kg).toBe(33);
  });
  it("uses Feledziak's Williams file before an Aston Martin saved assignment", () => {
    expect(lookup()(`teamForDriver({ "PIOTR FELEDZIAK": "Aston Martin" }, "PIOTR FELEDZIAK", 2, "Williams 26")`)).toBe("Williams");
  });
  it("keeps the same driver's fallback constructor separate for seasons 2 and 3", () => {
    const run = lookup();
    expect(run(`teamForDriver({}, "Piotr Feledziak", 2)`)).toBe("Williams");
    expect(run(`teamForDriver({}, "Piotr Feledziak", 3)`)).toBe("Aston Martin");
    expect(run(`teamForDriver({}, "Piotr Feledziak", 1)`)).toBe("");
  });
  it("reads replaced telemetry even when the number of sessions stays unchanged", () => {
    const run = lookup();
    expect(run(`teamFromTelemetry("PIOTR FELEDZIAK", 2)`)).toBe("Williams");
    run(`allSessions[1].results[0].team = "Ferrari"`);
    expect(run(`teamFromTelemetry("PIOTR FELEDZIAK", 2)`)).toBe("Ferrari");
  });
});