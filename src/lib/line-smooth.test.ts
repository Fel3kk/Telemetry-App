import { describe, expect, it } from "vitest";
import { maskFromPixels, smoothOnTrack } from "./line-smooth";
import { smoothRacingLine, smoothRacingLinePreservingCorners } from "./line-smooth";

describe("smoothRacingLine", () => {
  it("uses the same periodic smoothing at the seam as elsewhere", () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ x: 0.5 + 0.3 * Math.cos(i * Math.PI / 20), y: 0.5 + 0.3 * Math.sin(i * Math.PI / 20) }));
    const out = smoothRacingLine(pts, 2, false);
    const shifted = smoothRacingLine([...pts.slice(10), ...pts.slice(0, 10)], 2, false);
    expect(out[0]?.x).toBeCloseTo(shifted[30]?.x ?? 0, 10);
    expect(out[0]?.y).toBeCloseTo(shifted[30]?.y ?? 0, 10);
    expect(out[0]?.x).toBeLessThan(pts[0]?.x ?? 0);
  });
  it("keeps point count and start point", () => {
    const pts = Array.from({ length: 20 }, (_, i) => ({ x: i % 2 ? 0.6 : 0.4, y: i / 20 }));
    const out = smoothRacingLine(pts);
    expect(out).toHaveLength(20);
    expect(out[0]).toEqual(pts[0]);
    expect(Math.abs(out[5].x - 0.5)).toBeLessThan(0.1);
  });

  it("preserves hairpin and chicane apexes while smoothing the rest of the line", () => {
    const hairpin = [
      { x: 0.1, y: 0.3 }, { x: 0.2, y: 0.3 }, { x: 0.3, y: 0.3 },
      { x: 0.4, y: 0.3 }, { x: 0.5, y: 0.3 }, { x: 0.6, y: 0.3 },
      { x: 0.65, y: 0.4 }, { x: 0.65, y: 0.5 }, { x: 0.6, y: 0.6 },
      { x: 0.5, y: 0.65 }, { x: 0.4, y: 0.65 }, { x: 0.3, y: 0.65 },
      { x: 0.2, y: 0.65 }, { x: 0.1, y: 0.65 }, { x: 0.1, y: 0.55 },
      { x: 0.1, y: 0.45 }, { x: 0.1, y: 0.35 },
    ];
    const chicane = [
      { x: 0.1, y: 0.25 }, { x: 0.25, y: 0.25 }, { x: 0.35, y: 0.25 },
      { x: 0.42, y: 0.4 }, { x: 0.5, y: 0.55 }, { x: 0.58, y: 0.4 },
      { x: 0.65, y: 0.25 }, { x: 0.72, y: 0.1 }, { x: 0.79, y: 0.25 },
      { x: 0.86, y: 0.4 }, { x: 0.9, y: 0.25 }, { x: 0.9, y: 0.65 },
      { x: 0.7, y: 0.8 }, { x: 0.5, y: 0.8 }, { x: 0.3, y: 0.8 },
      { x: 0.1, y: 0.65 },
    ];
    const smoothHairpin = smoothRacingLinePreservingCorners(hairpin);
    const smoothChicane = smoothRacingLinePreservingCorners(chicane);
    const whiteTrackPixels = new Uint8ClampedArray(100 * 100 * 4);
    for (let index = 0; index < whiteTrackPixels.length; index += 4) {
      whiteTrackPixels[index] = 255;
      whiteTrackPixels[index + 1] = 255;
      whiteTrackPixels[index + 2] = 255;
      whiteTrackPixels[index + 3] = 255;
    }
    const smoothOnWhiteTrack = smoothOnTrack(
      hairpin,
      maskFromPixels(whiteTrackPixels, 100, 100),
    );

    expect(smoothHairpin[7]).toEqual(hairpin[7]);
    expect(smoothChicane[4]).toEqual(chicane[4]);
    expect(smoothChicane[7]).toEqual(chicane[7]);
    expect(smoothOnWhiteTrack[7]).toEqual(hairpin[7]);
    expect(smoothHairpin[1]).not.toEqual(hairpin[1]);
  });
});

describe("smoothOnTrack", () => {
  it("keeps points on the white track", () => {
    const w = 50, h = 50, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; const on = x >= 20 && x <= 22;
      data[i] = data[i + 1] = data[i + 2] = on ? 255 : 0; data[i + 3] = 255;
    }
    const mask = maskFromPixels(data, w, h);
    const pts = Array.from({ length: 20 }, (_, i) => ({ x: i % 2 ? 0.3 : 0.6, y: i / 20 }));
    const out = smoothOnTrack(pts, mask);
    for (const p of out.slice(1)) expect(Math.round(p.x * 49)).toBeGreaterThanOrEqual(20);
    for (const p of out.slice(1)) expect(Math.round(p.x * 49)).toBeLessThanOrEqual(22);
  });
});
