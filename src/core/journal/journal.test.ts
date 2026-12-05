import { describe, expect, it } from "vitest";
import { tradeSchema, type TradeInput, type CashFlow } from "./schema";
import {
  netPnl,
  grossPnl,
  realizedNet,
  status,
  rMultiple,
  plannedRR,
  outcome,
  avgExitPrice,
} from "./pnl";
import { computeStats } from "./stats";
import { analyseDiscipline } from "./discipline";

let n = 0;
const T = (
  p: Partial<TradeInput> & Pick<TradeInput, "side" | "entryPrice" | "quantity">,
) =>
  tradeSchema.parse({
    id: `t${++n}`,
    symbol: "BTCUSDT",
    entryTime: 1_000_000,
    stopLoss: {
      status: "set",
      price: p.side === "long" ? p.entryPrice * 0.9 : p.entryPrice * 1.1,
    },
    takeProfit: { status: "unknown" },
    ...p,
  });
const exit = (price: number, quantity: number, time = 2_000_000, fee = 0) => ({
  price,
  quantity,
  time,
  fee,
});

describe("per-trade P&L", () => {
  it("long with entry and exit fees", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 2,
      entryFee: 0.2,
      exits: [exit(110, 2, 2_000_000, 0.22)],
    });
    expect(grossPnl(t)).toBeCloseTo(20, 10);
    expect(netPnl(t)).toBeCloseTo(19.58, 10);
  });

  it("short wins when price falls and loses when it rises", () => {
    expect(
      netPnl(
        T({
          side: "short",
          entryPrice: 50,
          quantity: 10,
          exits: [exit(45, 10)],
        }),
      ),
    ).toBeCloseTo(50, 10);
    expect(
      netPnl(
        T({
          side: "short",
          entryPrice: 50,
          quantity: 10,
          exits: [exit(55, 10)],
        }),
      ),
    ).toBeCloseTo(-50, 10);
  });

  it("partial closes: realised so far, then final net", () => {
    const partial = T({
      side: "long",
      entryPrice: 100,
      quantity: 4,
      entryFee: 0.4,
      exits: [exit(105, 1, 2_000_000, 0.1)],
    });
    expect(status(partial)).toBe("partial");
    expect(netPnl(partial)).toBeUndefined();
    expect(realizedNet(partial)).toBeCloseTo(5 - 0.1 - 0.4, 10);

    const full = T({
      side: "long",
      entryPrice: 100,
      quantity: 4,
      entryFee: 0.4,
      exits: [exit(105, 1, 2_000_000, 0.1), exit(95, 3, 3_000_000, 0.3)],
    });
    expect(status(full)).toBe("closed");
    expect(grossPnl(full)).toBeCloseTo(5 - 15, 10);
    expect(netPnl(full)).toBeCloseTo(-10.8, 10);
    expect(avgExitPrice(full)).toBeCloseTo((105 + 95 * 3) / 4, 10);
  });

  it("float noise around zero counts as break-even", () => {
    const t = T({
      side: "long",
      entryPrice: 0.1 + 0.2,
      quantity: 1000,
      exits: [exit(0.3, 1000)],
    });
    expect(outcome(netPnl(t)!)).toBe("breakeven");
  });

  it("exchange-reported P&L overrides the price calculation; fees still apply", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      exits: [{ ...exit(110, 1, 2_000_000, 1), pnl: 9.5 }],
    });
    expect(netPnl(t)).toBeCloseTo(8.5, 10);
  });

  it("R multiple and planned R:R", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 2,
      stopLoss: { status: "set", price: 95 },
      takeProfit: { status: "set", price: 115 },
      exits: [exit(110, 2)],
    });
    expect(plannedRR(t)).toBeCloseTo(3, 10);
    expect(rMultiple(t)).toBeCloseTo(2, 10);
    expect(
      rMultiple(
        T({
          side: "long",
          entryPrice: 100,
          quantity: 1,
          stopLoss: { status: "none" },
          exits: [exit(110, 1)],
        }),
      ),
    ).toBeUndefined();
  });
});

describe("validation", () => {
  it("rejects closing more than the position", () => {
    expect(() =>
      T({
        side: "long",
        entryPrice: 100,
        quantity: 1,
        exits: [exit(110, 0.6), exit(111, 0.6)],
      }),
    ).toThrow(/exceeds/);
  });
  it("rejects a stop on the wrong side", () => {
    expect(() =>
      T({
        side: "short",
        entryPrice: 100,
        quantity: 1,
        stopLoss: { status: "set", price: 90 },
      }),
    ).toThrow(/above entry/);
  });
  it("rejects exits before entry", () => {
    expect(() =>
      T({
        side: "long",
        entryPrice: 100,
        quantity: 1,
        entryTime: 5_000,
        exits: [exit(110, 1, 4_000)],
      }),
    ).toThrow(/before entry/);
  });
});

describe("account statistics", () => {
  it("win rate excludes break-evens; PF, expectancy and avg win/loss", () => {
    const trades = [
      T({
        side: "long",
        entryPrice: 100,
        quantity: 1,
        exits: [exit(130, 1, 2_000_000)],
      }), // +30
      T({
        side: "long",
        entryPrice: 100,
        quantity: 1,
        exits: [exit(90, 1, 3_000_000)],
      }), // −10
      T({
        side: "short",
        entryPrice: 100,
        quantity: 1,
        exits: [exit(120, 1, 4_000_000)],
      }), // −20
      T({
        side: "long",
        entryPrice: 100,
        quantity: 1,
        exits: [exit(100, 1, 5_000_000)],
      }), // 0
    ];
    const s = computeStats(trades, [], 1000);
    expect(s.wins).toBe(1);
    expect(s.losses).toBe(2);
    expect(s.breakeven).toBe(1);
    expect(s.winRate).toBeCloseTo(1 / 3, 10);
    expect(s.profitFactor).toBeCloseTo(1, 10);
    expect(s.expectancy).toBeCloseTo(0, 10);
    expect(s.avgWin).toBeCloseTo(30, 10);
    expect(s.avgLoss).toBeCloseTo(15, 10);
    expect(s.winLossRatio).toBeCloseTo(2, 10);
    expect(s.maxConsecLosses).toBe(2);
  });

  it("deposits and withdrawals move equity but not returns or drawdown", () => {
    const trades = [
      T({
        side: "long",
        entryPrice: 100,
        quantity: 10,
        entryTime: 500,
        exits: [exit(110, 10, 1_000)],
      }), // +100
      T({
        side: "long",
        entryPrice: 100,
        quantity: 10,
        entryTime: 500,
        exits: [exit(80, 10, 3_000)],
      }), // −200
      T({
        side: "long",
        entryPrice: 100,
        quantity: 13,
        entryTime: 500,
        exits: [exit(110, 13, 5_000)],
      }), // +130
    ];
    const flows: CashFlow[] = [
      { id: "d", time: 2_000, amount: 900 },
      { id: "w", time: 4_000, amount: -500 },
    ];
    const s = computeStats(trades, flows, 1000);
    expect(s.equity).toBeCloseTo(1430, 10);
    expect(s.realizedPnl).toBeCloseTo(30, 10);
    expect(s.netDeposits).toBeCloseTo(400, 10);
    // TWR: 1.1 × (1 − 200/2000) × (1 + 130/1300) = 1.089
    expect(s.twrPct).toBeCloseTo(8.9, 8);
    // % drawdown on the TWR index: 0.99 / 1.1 − 1 = −10%; the −500 withdrawal is not a drawdown
    expect(s.maxDrawdownPct).toBeCloseTo(-10, 8);
    // $ drawdown on cumulative P&L: peak +100 → trough −100
    expect(s.maxDrawdownUsd).toBeCloseTo(-200, 10);
  });

  it("partial exits count toward realised P&L and equity but not trade statistics", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 2,
      entryFee: 1,
      exits: [exit(120, 1, 2_000_000)],
    });
    const s = computeStats([t], [], 1000);
    expect(s.closedCount).toBe(0);
    expect(s.partialCount).toBe(1);
    expect(s.realizedPnl).toBeCloseTo(19, 10);
    expect(s.equity).toBeCloseTo(1019, 10);
    expect(s.winRate).toBeUndefined();
  });

  it("return is undefined (not −100%) when there was no capital", () => {
    const s = computeStats(
      [
        T({
          side: "long",
          entryPrice: 100,
          quantity: 1,
          exits: [exit(110, 1)],
        }),
      ],
      [],
      0,
    );
    expect(s.twrPct).toBeUndefined();
    expect(s.equity).toBeCloseTo(10, 10);
  });
});

describe("discipline", () => {
  it("confirmed-missing stop is a rule break; unknown stop is a data gap", () => {
    const none = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      stopLoss: { status: "none" },
    });
    const unknown = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      stopLoss: { status: "unknown" },
    });
    const issues = analyseDiscipline([none, unknown], [], {
      startingBalance: 1000,
      maxRiskPct: 1,
    });
    expect(issues.get(none.id)!.map((i) => i.code)).toContain("NO_SL");
    expect(issues.get(unknown.id)!.map((i) => i.code)).toContain("SL_UNKNOWN");
    expect(issues.get(unknown.id)!.map((i) => i.code)).not.toContain("NO_SL");
  });

  it("risk limit uses equity at entry, including deposits", () => {
    const mk = (entryTime: number) =>
      T({
        side: "long",
        entryPrice: 100,
        quantity: 2,
        entryTime,
        stopLoss: { status: "set", price: 90 },
      }); // risk $20
    const before = mk(1_000);
    const after = mk(3_000);
    const issues = analyseDiscipline(
      [before, after],
      [{ id: "d", time: 2_000, amount: 2000 }],
      { startingBalance: 1000, maxRiskPct: 1 },
    );
    expect(issues.get(before.id)!.map((i) => i.code)).toContain(
      "RISK_TOO_HIGH",
    ); // 2% of 1000
    expect(issues.get(after.id)!.map((i) => i.code)).not.toContain(
      "RISK_TOO_HIGH",
    ); // 0.67% of 3000
  });

  it("flags losses beyond the stop including fees", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      stopLoss: { status: "set", price: 95 },
      exits: [exit(93, 1, 2_000_000, 0.5)],
    });
    const codes = analyseDiscipline([t], [], {
      startingBalance: 1000,
      maxRiskPct: 5,
    })
      .get(t.id)!
      .map((i) => i.code);
    expect(codes).toContain("LOSS_BEYOND_STOP"); // 7 lost on price vs 5 planned
  });

  it("does not call fees on a tight stop a moved stop", () => {
    // stop 0.2% away, exited exactly at the stop; 0.06% taker fee per side = 0.12 vs 0.2 planned
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      entryFee: 0.06,
      stopLoss: { status: "set", price: 99.8 },
      exits: [exit(99.8, 1, 2_000_000, 0.06)],
    });
    const codes = analyseDiscipline([t], [], {
      startingBalance: 1000,
      maxRiskPct: 5,
    })
      .get(t.id)
      ?.map((i) => i.code);
    expect(codes ?? []).not.toContain("LOSS_BEYOND_STOP"); // net −0.32 = 1.6R, price −0.2 = 1R
  });
});

describe("funding", () => {
  it("funding paid reduces net; funding received increases it", () => {
    const paid = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      funding: 1.5,
      exits: [exit(110, 1, 2_000_000, 0.1)],
    });
    expect(netPnl(paid)).toBeCloseTo(10 - 0.1 - 1.5, 10);
    const received = T({
      side: "short",
      entryPrice: 100,
      quantity: 1,
      funding: -0.75,
      exits: [exit(100, 1)],
    });
    expect(netPnl(received)).toBeCloseTo(0.75, 10);
  });

  it("funding hits equity and is reported separately from fees", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      entryFee: 0.2,
      funding: 2,
      exits: [exit(110, 1, 2_000_000, 0.3)],
    });
    const s = computeStats([t], [], 1000);
    expect(s.equity).toBeCloseTo(1000 + 10 - 0.5 - 2, 10);
    expect(s.closedFees).toBeCloseTo(0.5, 10);
    expect(s.closedFunding).toBeCloseTo(2, 10);
    expect(s.closedNet).toBeCloseTo(7.5, 10);
  });
});

describe("unknown balance", () => {
  it("keeps P&L and $ drawdown but reports no equity or % figures", () => {
    const t = T({
      side: "long",
      entryPrice: 100,
      quantity: 1,
      exits: [exit(90, 1)],
    });
    const s = computeStats([t], [], undefined);
    expect(s.equity).toBeUndefined();
    expect(s.twrPct).toBeUndefined();
    expect(s.maxDrawdownPct).toBeUndefined();
    expect(s.realizedPnl).toBeCloseTo(-10, 10);
    expect(s.maxDrawdownUsd).toBeCloseTo(-10, 10);
  });
});
