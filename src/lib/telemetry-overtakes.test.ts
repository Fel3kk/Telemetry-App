import { describe, expect, it } from "vitest";
import { lapOvertakesFor, raceOvertakeEventsFor } from "./telemetry-overtakes";

describe("lap overtake notes", () => {
  it("collapses repeated same-lap records per rival and direction", () => {
    expect(
      lapOvertakesFor(
        {
          overtakes_made: [
            { lap: 2, opponent: "Driver A" },
            { lap: 2, opponent: " driver a " },
            { lap: 2, opponent: "Driver B" },
            { lap: 3, opponent: "Driver A" },
            { lap: 3, opponent: "Driver B" },
          ],
          overtakes_suffered: [
            { lap: 2, opponent: "Driver A" },
            { lap: 2, opponent: "Driver A" },
          ],
        },
        2,
      ),
    ).toEqual({
      made: [
        { lap: 2, opponent: "Driver A" },
        { lap: 2, opponent: "Driver B" },
      ],
      suffered: [{ lap: 2, opponent: "Driver A" }],
    });
    expect(
      lapOvertakesFor(
        {
          overtakes_made: [
            { lap: 2, opponent: "Driver A" },
            { lap: 3, opponent: "Driver A" },
          ],
        },
        3,
      ).made,
    ).toEqual([{ lap: 3, opponent: "Driver A" }]);
  });

  it("returns no events for malformed stories or lap numbers", () => {
    expect(lapOvertakesFor(null, 1)).toEqual({ made: [], suffered: [] });
    expect(lapOvertakesFor({ overtakes_made: [{ lap: "1", opponent: "" }] }, 1)).toEqual({
      made: [],
      suffered: [],
    });
    expect(
      raceOvertakeEventsFor({ overtakes_made: [{ lap: "bad", opponent: "Driver A" }] }),
    ).toEqual({ made: [], suffered: [] });
  });
});
