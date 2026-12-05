import type { Side } from "@/core/journal/schema";

export interface RiskInput {
  balance: number;
  riskMode: "pct" | "usd";
  riskValue: number;
  entry: number;
  stop?: number;
  takeProfit?: number;
  leverage: number;
  /** taker fee per side, in % (e.g. 0.05) */
  feePct: number;
  /** maintenance margin rate, in % (e.g. 0.5) */
  mmrPct: number;
}

export interface RiskResult {
  side: Side;
  riskUsd: number;
  riskPct: number;
  stopDistance: number;
  stopDistancePct: number;
  quantity: number;
  notional: number;
  margin: number;
  feesRoundTrip: number;
  /** Loss if stopped out, including fees on both sides. */
  lossAtStop: number;
  rewardAtTp?: number;
  rr?: number;
  breakevenWinRate?: number;
  liquidationPrice?: number;
  warnings: { level: "critical" | "serious" | "warning"; text: string }[];
}

/**
 * Position size from a fixed risk amount: qty = risk / |entry − stop|.
 * Fees are solved for too, so the loss at the stop *including* fees equals the risk amount.
 */
export function calculateRisk(i: RiskInput): RiskResult | { error: string } {
  if (!(i.balance > 0)) return { error: "Enter your account balance." };
  if (!(i.entry > 0)) return { error: "Enter an entry price." };
  if (!i.stop || !(i.stop > 0)) return { error: "NO_STOP" };
  if (i.stop === i.entry)
    return { error: "Stop loss can't equal the entry price." };

  const side: Side = i.stop < i.entry ? "long" : "short";
  const riskUsd =
    i.riskMode === "pct" ? (i.balance * i.riskValue) / 100 : i.riskValue;
  if (!(riskUsd > 0)) return { error: "Enter how much you want to risk." };

  const stopDistance = Math.abs(i.entry - i.stop);
  const fee = i.feePct / 100;
  // loss per unit = price distance + fee on entry + fee on exit at stop
  const lossPerUnit = stopDistance + fee * i.entry + fee * i.stop;
  const quantity = riskUsd / lossPerUnit;
  const notional = quantity * i.entry;
  const lev = Math.max(1, i.leverage || 1);
  const margin = notional / lev;
  const feesRoundTrip = fee * i.entry * quantity + fee * i.stop * quantity;

  let rewardAtTp: number | undefined;
  let rr: number | undefined;
  const warnings: RiskResult["warnings"] = [];

  if (i.takeProfit && i.takeProfit > 0) {
    const tpOk =
      side === "long" ? i.takeProfit > i.entry : i.takeProfit < i.entry;
    if (!tpOk)
      warnings.push({
        level: "serious",
        text: `Take profit is on the wrong side of entry for a ${side}.`,
      });
    else {
      rewardAtTp =
        Math.abs(i.takeProfit - i.entry) * quantity -
        (fee * i.entry + fee * i.takeProfit) * quantity;
      rr = rewardAtTp / riskUsd;
    }
  } else {
    warnings.push({
      level: "warning",
      text: "No take profit — decide your exit before you enter so you know your risk:reward.",
    });
  }

  const mmr = i.mmrPct / 100;
  let liquidationPrice: number | undefined;
  if (lev > 1) {
    liquidationPrice =
      side === "long"
        ? i.entry * (1 - 1 / lev + mmr)
        : i.entry * (1 + 1 / lev - mmr);
    const liqBeforeStop =
      side === "long" ? liquidationPrice >= i.stop : liquidationPrice <= i.stop;
    if (liqBeforeStop) {
      warnings.push({
        level: "critical",
        text: `Liquidation (~${liquidationPrice.toPrecision(6)}) comes before your stop. Lower the leverage or you'll be liquidated instead of stopped out.`,
      });
    }
  }

  const riskPct = (riskUsd / i.balance) * 100;
  if (riskPct > 2)
    warnings.push({
      level: "serious",
      text: `Risking ${riskPct.toFixed(2)}% of the account on one trade. Most traders cap risk at 0.5–2%.`,
    });
  if (margin > i.balance)
    warnings.push({
      level: "critical",
      text: "Required margin exceeds your balance — raise leverage or reduce risk.",
    });
  if (rr !== undefined && rr < 1)
    warnings.push({
      level: "warning",
      text: `R:R of 1:${rr.toFixed(2)} needs a win rate above ${((1 / (1 + rr)) * 100).toFixed(0)}% to break even.`,
    });
  if (lev > 20)
    warnings.push({
      level: "serious",
      text: `${lev}x leverage leaves very little room for error.`,
    });

  return {
    side,
    riskUsd,
    riskPct,
    stopDistance,
    stopDistancePct: (stopDistance / i.entry) * 100,
    quantity,
    notional,
    margin,
    feesRoundTrip,
    lossAtStop: riskUsd,
    rewardAtTp,
    rr,
    breakevenWinRate: rr !== undefined && rr > 0 ? 1 / (1 + rr) : undefined,
    liquidationPrice,
    warnings,
  };
}
