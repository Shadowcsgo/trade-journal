/**
 * Local order book maintained from a REST snapshot + websocket diff stream, following Binance's documented procedure.
 * Pure state machine — no network — so sequencing rules are unit-testable.
 *
 * USDⓈ-M futures:  drop events with u < lastUpdateId; first applied event must satisfy U ≤ lastUpdateId ≤ u;
 *                  every later event's pu must equal the previous event's u.
 * Spot:            drop events with u ≤ lastUpdateId; first applied event must satisfy U ≤ lastUpdateId+1 ≤ u;
 *                  every later event's U must equal previous u + 1.
 * Any violation → the book is invalid and must be re-initialised from a fresh snapshot.
 *
 * Coverage: a snapshot holds only the top N levels, so prices beyond the snapshot's deepest level are UNKNOWN
 * (not empty). Aggregations report that boundary instead of treating unknown depth as zero liquidity.
 */

export type Market = "futures" | "spot";
export type PriceLevel = [string, string]; // [price, qty] as strings, as sent by Binance

export interface Snapshot {
  lastUpdateId: number;
  bids: PriceLevel[];
  asks: PriceLevel[];
}

export interface DepthEvent {
  E: number; // event time
  U: number; // first update id in event
  u: number; // final update id in event
  pu?: number; // futures: previous event's final update id
  b: PriceLevel[];
  a: PriceLevel[];
}

export type ApplyResult = "applied" | "skipped" | "gap" | "crossed";

export class LocalBook {
  readonly market: Market;
  bids = new Map<number, number>();
  asks = new Map<number, number>();
  lastUpdateId = 0;
  lastEventTime = 0;
  /** Deepest prices present in the snapshot: beyond these the book is unknown. */
  bidFloor = 0;
  askCeil = Infinity;
  private synced = false; // has the first post-snapshot event been applied?

  constructor(market: Market) {
    this.market = market;
  }

  loadSnapshot(s: Snapshot) {
    this.bids.clear();
    this.asks.clear();
    for (const [p, q] of s.bids) if (+q > 0) this.bids.set(+p, +q);
    for (const [p, q] of s.asks) if (+q > 0) this.asks.set(+p, +q);
    this.lastUpdateId = s.lastUpdateId;
    this.bidFloor = s.bids.length ? Math.min(...s.bids.map(([p]) => +p)) : 0;
    this.askCeil = s.asks.length
      ? Math.max(...s.asks.map(([p]) => +p))
      : Infinity;
    this.synced = false;
  }

  apply(ev: DepthEvent): ApplyResult {
    const fut = this.market === "futures";
    if (!this.synced) {
      if (fut ? ev.u < this.lastUpdateId : ev.u <= this.lastUpdateId)
        return "skipped";
      const target = fut ? this.lastUpdateId : this.lastUpdateId + 1;
      if (!(ev.U <= target && ev.u >= target)) return "gap";
      this.synced = true;
    } else {
      const linked = fut
        ? ev.pu === this.lastUpdateId
        : ev.U === this.lastUpdateId + 1;
      if (!linked) return "gap";
    }
    for (const [p, q] of ev.b) {
      const price = +p;
      if (+q === 0) this.bids.delete(price);
      else this.bids.set(price, +q);
    }
    for (const [p, q] of ev.a) {
      const price = +p;
      if (+q === 0) this.asks.delete(price);
      else this.asks.set(price, +q);
    }
    this.lastUpdateId = ev.u;
    this.lastEventTime = ev.E;
    const bb = this.bestBid();
    const ba = this.bestAsk();
    if (bb !== undefined && ba !== undefined && bb >= ba) return "crossed";
    return "applied";
  }

  isSynced() {
    return this.synced;
  }

  bestBid() {
    let m: number | undefined;
    for (const p of this.bids.keys()) if (m === undefined || p > m) m = p;
    return m;
  }
  bestAsk() {
    let m: number | undefined;
    for (const p of this.asks.keys()) if (m === undefined || p < m) m = p;
    return m;
  }
  mid() {
    const b = this.bestBid();
    const a = this.bestAsk();
    return b !== undefined && a !== undefined ? (b + a) / 2 : undefined;
  }
}

export interface DepthBand {
  pct: number;
  bidUsd: number | undefined; // undefined when the band reaches beyond known depth
  askUsd: number | undefined;
  imbalance: number | undefined; // (bid − ask) / (bid + ask)
}

/** Resting USD within ±pct of mid. A side is undefined if the band extends past the snapshot's known range. */
export function depthBands(book: LocalBook, pcts: number[]): DepthBand[] {
  const mid = book.mid();
  if (mid === undefined) return [];
  return pcts.map((pct) => {
    const lo = mid * (1 - pct / 100);
    const hi = mid * (1 + pct / 100);
    let bid = 0,
      ask = 0;
    for (const [p, q] of book.bids) if (p >= lo) bid += p * q;
    for (const [p, q] of book.asks) if (p <= hi) ask += p * q;
    const bidUsd = lo >= book.bidFloor ? bid : undefined;
    const askUsd = hi <= book.askCeil ? ask : undefined;
    return {
      pct,
      bidUsd,
      askUsd,
      imbalance:
        bidUsd !== undefined && askUsd !== undefined && bidUsd + askUsd > 0
          ? (bidUsd - askUsd) / (bidUsd + askUsd)
          : undefined,
    };
  });
}

export interface LadderRow {
  price: number; // bucket lower bound (bids) / upper bound (asks)
  side: "bid" | "ask";
  usd: number;
  qty: number;
  known: boolean; // false → bucket lies beyond snapshot coverage (depth unknown, not zero)
}

/**
 * Aggregate into fixed price steps. Bids round DOWN and asks round UP so the best bid and best ask
 * can never share a bucket. Returns asks (high→low) then bids (high→low), `levels` buckets per side.
 */
export function aggregateLadder(
  book: LocalBook,
  step: number,
  levels: number,
): LadderRow[] {
  const bb = book.bestBid();
  const ba = book.bestAsk();
  if (bb === undefined || ba === undefined || !(step > 0)) return [];
  const k = (x: number) => Math.round(x * 1e8) / 1e8; // kill float drift in bucket keys
  const bidTop = k(Math.floor(bb / step) * step);
  const askBottom = k(Math.ceil(ba / step) * step);

  const bidAgg = new Map<number, { usd: number; qty: number }>();
  for (const [p, q] of book.bids) {
    const key = k(Math.floor(p / step) * step);
    const cur = bidAgg.get(key) ?? { usd: 0, qty: 0 };
    bidAgg.set(key, { usd: cur.usd + p * q, qty: cur.qty + q });
  }
  const askAgg = new Map<number, { usd: number; qty: number }>();
  for (const [p, q] of book.asks) {
    const key = k(Math.ceil(p / step) * step);
    const cur = askAgg.get(key) ?? { usd: 0, qty: 0 };
    askAgg.set(key, { usd: cur.usd + p * q, qty: cur.qty + q });
  }

  const asks: LadderRow[] = [];
  for (let i = levels - 1; i >= 0; i--) {
    const price = k(askBottom + i * step);
    const v = askAgg.get(price);
    asks.push({
      price,
      side: "ask",
      usd: v?.usd ?? 0,
      qty: v?.qty ?? 0,
      known: price <= book.askCeil,
    });
  }
  const bids: LadderRow[] = [];
  for (let i = 0; i < levels; i++) {
    const price = k(bidTop - i * step);
    const v = bidAgg.get(price);
    // a bid bucket [price, price+step) is fully known only if its lower edge is inside coverage
    bids.push({
      price,
      side: "bid",
      usd: v?.usd ?? 0,
      qty: v?.qty ?? 0,
      known: price >= book.bidFloor,
    });
  }
  return [...asks, ...bids];
}

/** A "nice" bucket size (1/2/5 × 10^n) near `targetPct` of price. */
export function niceStep(price: number, targetPct = 0.05) {
  const raw = (price * targetPct) / 100;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
}
