/**
 * Crowding: who is adding positions, from two OBSERVED series (no model).
 *  - funding rate: positive → longs pay shorts (perp above index, long demand); negative → the reverse
 *  - open-interest change in contracts (not USD, so a price move alone doesn't change it)
 */
export type Quadrant =
  "longs-adding" | "shorts-adding" | "longs-exiting" | "shorts-exiting";

export const QUADRANTS: Record<Quadrant, { label: string; hint: string }> = {
  "longs-adding": {
    label: "Longs piling in",
    hint: "Funding positive, open interest rising",
  },
  "shorts-adding": {
    label: "Shorts piling in",
    hint: "Funding negative, open interest rising",
  },
  "longs-exiting": {
    label: "Longs leaving",
    hint: "Funding positive, open interest falling",
  },
  "shorts-exiting": {
    label: "Shorts leaving",
    hint: "Funding negative, open interest falling",
  },
};

export function quadrant(fundingApr: number, oiChangePct: number): Quadrant {
  if (oiChangePct >= 0)
    return fundingApr >= 0 ? "longs-adding" : "shorts-adding";
  return fundingApr >= 0 ? "longs-exiting" : "shorts-exiting";
}

/** Funding per interval → simple annual %, so 1h, 4h and 8h contracts compare. */
export const annualise = (rate: number, intervalHours: number) =>
  rate * (24 / intervalHours) * 365 * 100;

/** % change between the first and last point at least `spanMs` apart; undefined if the series doesn't cover it. */
export function changeOver(
  points: { timestamp: number; value: number }[],
  spanMs: number,
): number | undefined {
  if (points.length < 2) return undefined;
  const s = [...points].sort((a, b) => a.timestamp - b.timestamp);
  const last = s[s.length - 1];
  const first = [...s]
    .reverse()
    .find((p) => last.timestamp - p.timestamp >= spanMs);
  if (!first || first.value <= 0) return undefined;
  return (last.value / first.value - 1) * 100;
}
