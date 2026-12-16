import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const script = readFileSync(
  new URL("../components/f1/analyzer/engine.js", import.meta.url),
  "utf8",
);
const compareCode = script.slice(
  script.indexOf("function renderCompareTab()"),
  script.indexOf("function renderPaceDeltaChart()"),
);

function renderCompare(data: unknown, runCharts = false) {
  const elements: Record<string, { style?: Record<string, string>; [key: string]: unknown }> = {
    compareEmpty: { style: {} },
    compareContent: { style: {} },
    compareDriverSelect: {
      value: "",
      innerHTML: "",
      dataset: {},
      addEventListener: () => {},
    },
  };
  const context = vm.createContext({
    currentData: data,
    charts: {},
    document: {
      getElementById: (id: string) => elements[id] ?? null,
      querySelector: () => null,
    },
    normalizeTeamName: () => "",
    getComparisonDriverColor: () => "#fff",
    fmtLapMs: () => "—",
  });
  vm.runInContext(compareCode, context);
  if (runCharts) {
    vm.runInContext('renderCompareCharts({ name: "PLAYER" }, "RIVAL")', context);
  } else {
    vm.runInContext("renderCompareTab()", context);
  }
  return {
    empty: elements.compareEmpty.style?.display,
    content: elements.compareContent.style?.display,
  };
}

describe("legacy analyzer telemetry comparison", () => {
  it("shows the empty state when driver lap-time data is not an array", () => {
    expect(
      renderCompare({
        driver_name: "PLAYER",
        race_story: { driver_lap_times: {} },
      }),
    ).toEqual({ empty: "block", content: "none" });
  });

  it("ignores driver entries with missing or non-array lap data", () => {
    expect(
      renderCompare({
        driver_name: "PLAYER",
        race_story: {
          player_name: "PLAYER",
          driver_lap_times: [{ name: "PLAYER" }, { name: "RIVAL", laps: null }],
        },
      }),
    ).toEqual({ empty: "block", content: "none" });
  });

  it("renders chart calculations safely when the selected drivers lack lap arrays", () => {
    expect(
      renderCompare(
        {
          race_story: {
            driver_lap_times: [{ name: "PLAYER" }, { name: "RIVAL" }],
          },
        },
        true,
      ),
    ).toEqual({ empty: undefined, content: undefined });
  });
});
