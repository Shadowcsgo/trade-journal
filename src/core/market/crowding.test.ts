import { describe, expect, it } from "vitest";
import { annualise, changeOver, quadrant } from "./crowding";

describe("crowding", () => {
  it("classifies the four quadrants", () => {
    expect(quadrant(10, 5)).toBe("longs-adding");
    expect(quadrant(-10, 5)).toBe("shorts-adding");
    expect(quadrant(10, -5)).toBe("longs-exiting");
    expect(quadrant(-10, -5)).toBe("shorts-exiting");
  });
  it("annualises by funding interval", () => {
    expect(annualise(0.0001, 8)).toBeCloseTo(10.95, 2);
    expect(annualise(0.0001, 4)).toBeCloseTo(21.9, 2);
  });
  it("measures change over the span and refuses short series", () => {
    const h = 3600e3;
    const pts = Array.from({ length: 25 }, (_, i) => ({
      timestamp: i * h,
      value: 100 + i,
    }));
    expect(changeOver(pts, 24 * h)).toBeCloseTo(24, 6);
    expect(changeOver(pts.slice(0, 5), 24 * h)).toBeUndefined();
  });
});
