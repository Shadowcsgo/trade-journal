import { describe, expect, it } from "vitest";
import {
  isSolanaAddress,
  parsePositions,
  pricesResponse,
  SOL_MINT,
  valueWallet,
} from "./jupiter";

// Shape copied from a real /v1/positions response (values changed).
const row = {
  positionPubkey: "pos1",
  marketMint: SOL_MINT,
  side: "short",
  size: "1000.00",
  sizeUsdDelta: "1000000000",
  collateral: "100.00",
  collateralUsd: "100000000",
  value: "95.00",
  leverage: "10.0",
  entryPrice: "72.62",
  markPrice: "73.00",
  liquidationPrice: "79.47",
  pnlAfterFeesUsd: "-5.00",
  totalFeesUsd: "1.20",
  createdTime: 1_796_239_632,
  tpslRequests: [
    { requestType: "tp", triggerPriceUsd: "70000000", entirePosition: true },
  ],
};

describe("Jupiter live positions", () => {
  it("reads the human-readable fields, not the raw 6-decimal ones", () => {
    const [p] = parsePositions({ dataList: [row], count: 1 });
    expect(p).toMatchObject({
      symbol: "SOL",
      side: "short",
      sizeUsd: 1000,
      collateralUsd: 100,
      valueUsd: 95,
      entry: 72.62,
      liquidation: 79.47,
      pnlUsd: -5,
    });
    expect(p.openedAt).toBe(1_796_239_632_000);
    expect(p.hasTakeProfit).toBe(true);
    expect(p.hasStopLoss).toBe(false);
  });
  it("rejects a response with a missing price instead of guessing", () => {
    const { entryPrice: _drop, ...bad } = row;
    void _drop;
    expect(() => parsePositions({ dataList: [bad] })).toThrow();
  });
});

describe("wallet value", () => {
  it("prices native SOL under the wrapped mint and skips illiquid tokens", () => {
    const v = valueWallet(
      {
        SOL: { uiAmount: 2 },
        usdc: { uiAmount: 50 },
        spam: { uiAmount: 1e9 },
        nop: { uiAmount: 5 },
      },
      {
        [SOL_MINT]: { usdPrice: 100, liquidity: 1e9 },
        usdc: { usdPrice: 1, liquidity: 1e9 },
        spam: { usdPrice: 1, liquidity: 10 },
      },
    );
    expect(v.totalUsd).toBe(250);
    expect(v.uncounted).toBe(2);
  });
  it("checks address shape", () => {
    expect(isSolanaAddress(SOL_MINT)).toBe(true);
    expect(isSolanaAddress("0xabc")).toBe(false);
  });
});

describe("price response", () => {
  it("treats a token without a usable price as unpriced instead of failing", () => {
    const p = pricesResponse.parse({
      a: { usdPrice: 2, liquidity: 1e6 },
      b: { usdPrice: "NaN" },
      c: null,
    });
    expect(p).toEqual({ a: { usdPrice: 2, liquidity: 1e6 }, b: null, c: null });
  });
});
