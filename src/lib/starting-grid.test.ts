import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const script = readFileSync(new URL("../components/f1/analyzer/engine.js", import.meta.url), "utf8");
const helper = script.slice(
  script.indexOf("function hasGridPenalty("),
  script.indexOf("function buildStartingGridData("),
);

function isPenalized(entry: { name: string; position: number }, entries: { name: string; position: number }[], qualifying: Record<string, number>) {
  const context = vm.createContext({});
  vm.runInContext(helper, context);
  return vm.runInContext(
    `hasGridPenalty(
      { name: ${JSON.stringify(entry.name)}, position: ${entry.position} },
      ${JSON.stringify(entries)},
      new Map(${JSON.stringify(Object.entries(qualifying))}),
    )`,
    context,
  );
}

describe("starting-grid penalty labels", () => {
  it("does not label a driver penalized when they gained places", () => {
    expect(
      isPenalized(
        { name: "DRIVER A", position: 5 },
        [
          { name: "DRIVER A", position: 5 },
          { name: "DRIVER B", position: 4 },
        ],
        { "DRIVER A": 10, "DRIVER B": 12 },
      ),
    ).toBe(false);
  });

  it("labels a driver dropped behind a lower qualifier", () => {
    expect(
      isPenalized(
        { name: "DRIVER A", position: 10 },
        [
          { name: "DRIVER A", position: 10 },
          { name: "DRIVER B", position: 9 },
        ],
        { "DRIVER A": 8, "DRIVER B": 12 },
      ),
    ).toBe(true);
  });
});
