/**
 * Synthetic demo journal. Every trade is tagged source: "demo" and the UI shows a persistent notice
 * while any demo trade exists, so it can never be mistaken for real history.
 */
import type { Trade } from "./schema";

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ASSETS = [
  { symbol: "BTCUSDT", price: 68000, vol: 0.012 },
  { symbol: "ETHUSDT", price: 3400, vol: 0.016 },
  { symbol: "SOLUSDT", price: 175, vol: 0.022 },
  { symbol: "XRPUSDT", price: 0.62, vol: 0.02 },
];

export function generateDemoTrades(
  makeId: () => string,
  now: number,
  count = 120,
): Trade[] {
  const rnd = mulberry32(42);
  const out: Trade[] = [];
  const span = 120 * 86400000;
  let t = now - span;
  for (let i = 0; i < count; i++) {
    t += (span / count) * (0.4 + rnd() * 1.2);
    if (t > now - 3600000) break;
    const a = ASSETS[Math.floor(rnd() * ASSETS.length)];
    a.price *= 1 + (rnd() - 0.48) * a.vol * 3;
    const side = rnd() < 0.58 ? "long" : "short";
    const d = side === "long" ? 1 : -1;
    const entry = +a.price.toPrecision(6);
    const stopDist = entry * a.vol * (0.6 + rnd());
    const disciplined = rnd() > 0.2;
    const sl = disciplined ? +(entry - d * stopDist).toPrecision(6) : undefined;
    const tp =
      disciplined && rnd() > 0.15
        ? +(entry + d * stopDist * (1.2 + rnd() * 1.8)).toPrecision(6)
        : undefined;
    const qty = +((10000 * (0.006 + rnd() * 0.008)) / stopDist).toPrecision(4);
    const r = rnd();
    const exitAt =
      r < (disciplined ? 0.47 : 0.38)
        ? (tp ?? entry + d * stopDist * (0.5 + rnd() * 2.5))
        : r < 0.55
          ? entry
          : (sl ?? entry - d * stopDist * (1 + rnd() * 2));
    const exitTime = Math.round(t + (0.3 + rnd() * 30) * 3600000);
    const fee = (p: number, q: number) => +(p * q * 0.0004).toFixed(2);
    const partial = rnd() < 0.2 && exitAt !== entry;
    const exits = partial
      ? [
          {
            price: +(entry + (exitAt - entry) * 0.5).toPrecision(6),
            quantity: +(qty / 2).toPrecision(6),
            time: Math.round((t + exitTime) / 2),
            fee: fee(entry, qty / 2),
          },
          {
            price: +exitAt.toPrecision(6),
            quantity: +(qty - +(qty / 2).toPrecision(6)).toPrecision(8),
            time: exitTime,
            fee: fee(exitAt, qty / 2),
          },
        ]
      : [
          {
            price: +exitAt.toPrecision(6),
            quantity: qty,
            time: exitTime,
            fee: fee(exitAt, qty),
          },
        ];
    out.push({
      id: makeId(),
      symbol: a.symbol,
      side,
      entryPrice: entry,
      quantity: qty,
      entryTime: Math.round(t),
      entryFee: fee(entry, qty),
      funding: 0,
      exits,
      stopLoss: sl ? { status: "set", price: sl } : { status: "none" },
      takeProfit: tp ? { status: "set", price: tp } : { status: "none" },
      leverage: [2, 3, 5, 10, 10, 20, 25][Math.floor(rnd() * 7)],
      notes: disciplined ? undefined : "Entered on impulse",
      source: "demo",
    });
  }
  return out;
}
