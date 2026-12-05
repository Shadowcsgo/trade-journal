import { describe, expect, it } from "vitest";
import { distToSegment, hits, simplify, smoothPath, snapTo } from "./shapes";

describe("drawing geometry", () => {
  it("measures distance to a segment, clamped to its ends", () => {
    expect(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(
      3,
    );
    expect(
      distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }),
    ).toBe(5);
  });
  it("simplifies a straight wobble-free stroke to its ends", () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 2 * i }));
    expect(simplify(pts)).toEqual([pts[0], pts[49]]);
  });
  it("keeps corners", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
      { x: 10, y: 10 },
    ];
    expect(simplify(pts)).toEqual([pts[0], pts[2], pts[4]]);
  });
  it("hit-tests outlines, not interiors, for rectangles", () => {
    const r = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(hits("rect", r, { x: 1, y: 50 }, 4)).toBe(true);
    expect(hits("rect", r, { x: 50, y: 50 }, 4)).toBe(false);
    expect(hits("hline", [{ x: 0, y: 10 }], { x: 500, y: 12 }, 4)).toBe(true);
  });
  it("builds a path and snaps to a grid", () => {
    expect(
      smoothPath([
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ]),
    ).toBe("M0,0 L1,1");
    expect(snapTo(23, 20)).toBe(20);
    expect(snapTo(31, 20)).toBe(40);
  });
});

import { spread } from "@/components/charts/bubble-plot";

describe("bubble spreading", () => {
  it("leaves no two bubbles overlapping and keeps lone ones in place", () => {
    const nodes = [
      { id: "a", x: 100, y: 100, r: 20, label: "BTC" },
      { id: "b", x: 105, y: 100, r: 20, label: "ETH" },
      { id: "c", x: 100, y: 100, r: 15, label: "SOL" },
      { id: "far", x: 400, y: 300, r: 10, label: "X" },
    ];
    const p = spread(nodes, { x0: 0, x1: 600, y0: 0, y1: 500 });
    for (const i of ["a", "b", "c"])
      for (const j of ["a", "b", "c"]) {
        if (i >= j) continue;
        const [n1, n2] = [
          nodes.find((n) => n.id === i)!,
          nodes.find((n) => n.id === j)!,
        ];
        const d = Math.hypot(
          p.get(i)!.x - p.get(j)!.x,
          p.get(i)!.y - p.get(j)!.y,
        );
        expect(d).toBeGreaterThanOrEqual(n1.r + n2.r - 0.5);
      }
    expect(p.get("far")).toEqual({ x: 400, y: 300 });
  });
});
