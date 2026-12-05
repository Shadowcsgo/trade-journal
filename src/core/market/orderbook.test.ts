import { describe, expect, it } from "vitest";
import {
  LocalBook,
  aggregateLadder,
  depthBands,
  niceStep,
  type DepthEvent,
} from "./orderbook";

const snap = {
  lastUpdateId: 100,
  bids: [
    ["99.5", "2"],
    ["99.0", "1"],
    ["98.0", "4"],
  ] as [string, string][],
  asks: [
    ["100.5", "1"],
    ["101.0", "3"],
    ["102.0", "2"],
  ] as [string, string][],
};
const ev = (
  U: number,
  u: number,
  pu: number,
  b: [string, string][] = [],
  a: [string, string][] = [],
): DepthEvent => ({ E: u, U, u, pu, b, a });

describe("futures sequencing", () => {
  it("skips stale events, applies the bridging event, then requires pu continuity", () => {
    const book = new LocalBook("futures");
    book.loadSnapshot(snap);
    expect(book.apply(ev(90, 95, 89))).toBe("skipped"); // u < lastUpdateId
    expect(book.apply(ev(98, 103, 97, [["99.5", "5"]]))).toBe("applied"); // U ≤ 100 ≤ u
    expect(book.bids.get(99.5)).toBe(5);
    expect(book.apply(ev(104, 106, 103, [["99.0", "0"]]))).toBe("applied");
    expect(book.bids.has(99.0)).toBe(false);
    expect(book.apply(ev(110, 112, 109))).toBe("gap"); // pu 109 ≠ 106 → resync
  });

  it("detects a first event that doesn't bridge the snapshot", () => {
    const book = new LocalBook("futures");
    book.loadSnapshot(snap);
    expect(book.apply(ev(105, 110, 104))).toBe("gap");
  });

  it("flags a crossed book", () => {
    const book = new LocalBook("futures");
    book.loadSnapshot(snap);
    expect(book.apply(ev(99, 101, 98, [["100.6", "1"]]))).toBe("crossed");
  });
});

describe("spot sequencing", () => {
  it("uses U = previous u + 1", () => {
    const book = new LocalBook("spot");
    book.loadSnapshot(snap);
    expect(book.apply(ev(95, 100, 0))).toBe("skipped"); // u ≤ lastUpdateId
    expect(book.apply(ev(101, 104, 0))).toBe("applied");
    expect(book.apply(ev(105, 107, 0))).toBe("applied");
    expect(book.apply(ev(109, 110, 0))).toBe("gap");
  });
});

describe("aggregation", () => {
  it("never puts best bid and best ask in the same bucket and sums notional", () => {
    const book = new LocalBook("futures");
    book.loadSnapshot(snap);
    const rows = aggregateLadder(book, 1, 3);
    const asks = rows.filter((r) => r.side === "ask");
    const bids = rows.filter((r) => r.side === "bid");
    expect(asks.map((r) => r.price)).toEqual([103, 102, 101]);
    expect(bids.map((r) => r.price)).toEqual([99, 98, 97]);
    // ask bucket 101 = (100, 101] → 100.5×1 + 101×3
    expect(asks.find((r) => r.price === 101)!.usd).toBeCloseTo(100.5 + 303, 9);
    // bid bucket 99 = [99, 100) → 99.5×2 + 99×1
    expect(bids.find((r) => r.price === 99)!.usd).toBeCloseTo(199 + 99, 9);
    // buckets past the snapshot's deepest level are unknown, not empty
    expect(asks.find((r) => r.price === 103)!.known).toBe(false);
    expect(bids.find((r) => r.price === 97)!.known).toBe(false);
  });

  it("depth bands report unknown beyond coverage", () => {
    const book = new LocalBook("futures");
    book.loadSnapshot(snap);
    const [near, far] = depthBands(book, [1, 5]);
    expect(near.bidUsd).toBeCloseTo(99.5 * 2 + 99 * 1, 9); // ≥ 99.0 (mid 100 × 0.99)
    expect(near.askUsd).toBeCloseTo(100.5 + 303, 9);
    expect(far.bidUsd).toBeUndefined();
    expect(far.imbalance).toBeUndefined();
  });

  it("nice steps", () => {
    expect(niceStep(60000, 0.05)).toBe(20); // raw 30 → nearest 1-2-5 step
    expect(niceStep(3000, 0.05)).toBe(2); // raw 1.5
    expect(niceStep(0.6, 0.05)).toBeCloseTo(0.0002, 12); // raw 0.0003
  });
});
