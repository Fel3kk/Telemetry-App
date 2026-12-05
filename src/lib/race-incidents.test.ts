import { describe, expect, it } from "vitest";
import { buildIncidentTimeline, buildOvertakeTimeline } from "./race-incidents";

const laps = [
  { lap: 1, lap_time_ms: 90000, damage: { fl_wing: 0, drs_fault: false } },
  { lap: 2, lap_time_ms: 91250, damage: { fl_wing: 12, drs_fault: true } },
  { lap: 3, lap_time_ms: 90500, damage: { fl_wing: 12, drs_fault: true } },
];

describe("race incident timeline", () => {
  it("separates warnings, penalties, collisions and mechanical events with recorded lap and time", () => {
    const timeline = buildIncidentTimeline({
      warnings: [{ lap: 1, time: 81.2, description: "Track limits" }],
      penalties: [{ lap: 2, time: 173.4, description: "5 second penalty" }],
      collisions: [{ lap: 2, time: 172.1, rival: "ALONSO" }],
    }, laps);

    expect(timeline.map((event) => event.kind)).toEqual(["warning", "collision", "penalty", "mechanical"]);
    expect(timeline[0]).toMatchObject({ lap: 1, time: 81.2, description: "Track limits" });
    expect(timeline[1]).toMatchObject({ lap: 2, time: 172.1, rival: "ALONSO", lapTimeImpactMs: 1250, comparisonLap: 1 });
    expect(timeline[1]?.damage).toEqual([
      { part: "fl_wing", from: 0, to: 12, delta: 12, fault: false },
      { part: "drs_fault", from: null, to: null, delta: null, fault: true },
    ]);
  });

  it("does not report persistent damage as a new incident on every lap", () => {
    const timeline = buildIncidentTimeline({}, laps);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]).toMatchObject({ kind: "mechanical", lap: 2 });
  });

  it("preserves missing incident impact instead of inventing measurements", () => {
    const [event] = buildIncidentTimeline({ collisions: [{ description: "Sidepod contact" }] }, [{ lap: 4 }]);
    expect(event).toMatchObject({ lap: null, time: null, lapTimeImpactMs: null, comparisonLap: null, damage: [] });
  });
});

describe("overtake timeline", () => {
  it("adds team identity and distinguishes evidenced pit-lane passes", () => {
    const timeline = buildOvertakeTimeline({
      classification: [{ name: "ALONSO", team: "Aston Martin Aramco '26" }],
      overtakes_made: [{ lap: 2, opponent: "ALONSO", pit_lane: true }],
      overtakes_suffered: [{ lap: 3, opponent: "ALONSO" }],
    }, laps);

    expect(timeline[0]).toMatchObject({ direction: "made", opponent: "ALONSO", team: "Aston Martin", location: "pit" });
    expect(timeline[1]).toMatchObject({ direction: "lost", location: "unknown" });
  });

  it("uses recorded pit status when the overtake has no explicit location", () => {
    const [event] = buildOvertakeTimeline({ overtakes_made: [{ lap: 2, opponent: "ALONSO" }] }, [{ ...laps[1], pit_status: 1 }]);
    expect(event?.location).toBe("pit");
  });
});
