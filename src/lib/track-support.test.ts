import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const legacyTrackHelpers = [
  new URL("../components/f1/analyzer/engine.js", import.meta.url),
  new URL("../../public/app/script.js", import.meta.url),
].map((url) => {
  const source = readFileSync(url, "utf8");
  const mapsStart = source.indexOf("const trackToFlag = {");
  const mapsEnd = source.indexOf("// Initialize Supabase lazily", mapsStart);
  const normalizeStart = source.indexOf("function normalizeTrackName(");
  const normalizeEnd = source.indexOf("function getTrackCalendarIndex(", normalizeStart);

  if ([mapsStart, mapsEnd, normalizeStart, normalizeEnd].some((index) => index < 0)) {
    throw new Error(`Could not find Sepang track helpers in ${url.pathname}`);
  }

  return vm.runInNewContext(
    `${source.slice(mapsStart, mapsEnd)}
      ${source.slice(normalizeStart, normalizeEnd)}
      ({ normalizeTrackName, trackToFlag, getTrackRaceLength })`,
  ) as {
    normalizeTrackName: (name: string) => string;
    trackToFlag: Record<string, string>;
    getTrackRaceLength: (name: string) => number | null;
  };
});

describe("Sepang website track support", () => {
  it.each(legacyTrackHelpers)(
    "normalizes Malaysia aliases and provides the flag and race distance",
    (helpers) => {
      for (const name of [
        "Sepang",
        "Malaysia",
        "Malaysia (Sepang)",
        "Sepang International Circuit",
      ]) {
        expect(helpers.normalizeTrackName(name)).toBe("sepang");
        expect(helpers.trackToFlag[helpers.normalizeTrackName(name)]).toBe("🇲🇾");
        expect(helpers.getTrackRaceLength(name)).toBe(56);
      }
    },
  );
});
