import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const script = readFileSync(new URL("../../public/app/script.js", import.meta.url), "utf8");
const identity = readFileSync(new URL("../../public/app/identity.js", import.meta.url), "utf8");
const nameHelpers = script.slice(
  script.indexOf("function standingsDriverName"),
  script.indexOf("// Team lookup"),
);
const fingerprintHelper = script.slice(
  script.indexOf("function sessionFingerprint"),
  script.indexOf("function computeSeasonStandings"),
);
const standings = script.slice(
  script.indexOf("function computeSeasonStandings"),
  script.indexOf("function driverProfileStats"),
);

describe("legacy standings classification", () => {
  it("does not score a qualifying upload mistakenly categorized as a race", () => {
    const context = vm.createContext({
      currentSeason: 1,
      allSessions: [
        {
          id: "qualifying",
          season: 1,
          track_name: "Melbourne",
          category: "Race",
          session_type: "Q3",
          results: [{ name: "PIOTR FELEDZIAK", position: 1 }],
        },
        {
          id: "race",
          season: 1,
          track_name: "Melbourne",
          category: "Race",
          session_type: "Race",
          results: [{ name: "PIOTR FELEDZIAK", position: 2 }],
        },
      ],
    });
    vm.runInContext(identity, context);
    vm.runInContext(`${nameHelpers}${fingerprintHelper}${standings}`, context);

    expect(vm.runInContext("computeSeasonStandings(1)['PIOTR FELEDZIAK'].points", context)).toBe(
      18,
    );
  });
});
