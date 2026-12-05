/**
 * Rule checks per trade. Two kinds, labelled as such in the UI:
 *  - "rule": objective, computed from the trade's own data (missing stop, risk above limit, loss beyond stop…)
 *  - "heuristic": behavioural patterns that can have innocent explanations (revenge trading, overtrading)
 * Missing information ("unknown" stop/target) is reported as data quality, never as a violation.
 */
import {
  closeTime,
  grossPnl,
  isClosed,
  notional,
  plannedRisk,
  plannedRR,
  realizedNet,
} from "./pnl";
import type { Trade, CashFlow } from "./schema";
import { buildLedger, dayKey, equityBefore } from "./stats";

export type Severity = "critical" | "serious" | "warning" | "info";
export type IssueCode =
  | "NO_SL"
  | "SL_UNKNOWN"
  | "NO_TP"
  | "TP_UNKNOWN"
  | "RISK_TOO_HIGH"
  | "POOR_RR"
  | "LOSS_BEYOND_STOP"
  | "LIQUIDATED"
  | "HIGH_LEVERAGE"
  | "REVENGE"
  | "OVERTRADING";

export interface Issue {
  code: IssueCode;
  severity: Severity;
  title: string;
  detail: string;
}

export const ISSUE_INFO: Record<
  IssueCode,
  {
    severity: Severity;
    kind: "rule" | "heuristic" | "data";
    title: string;
    advice: string;
  }
> = {
  NO_SL: {
    severity: "critical",
    kind: "rule",
    title: "No stop loss",
    advice:
      "This trade was entered without a stop loss, so its risk was undefined. Do not trade without a stop loss.",
  },
  SL_UNKNOWN: {
    severity: "info",
    kind: "data",
    title: "Stop loss not recorded",
    advice:
      "The import didn't include stop-loss data, so we can't tell whether one was used. Edit the trade to record it.",
  },
  NO_TP: {
    severity: "warning",
    kind: "rule",
    title: "No take profit",
    advice:
      "No target was set, so planned risk:reward can't be measured. Decide your exit before entering.",
  },
  TP_UNKNOWN: {
    severity: "info",
    kind: "data",
    title: "Take profit not recorded",
    advice: "The import didn't include take-profit data.",
  },
  RISK_TOO_HIGH: {
    severity: "serious",
    kind: "rule",
    title: "Risk above your limit",
    advice:
      "Entry-to-stop distance × size risked more of equity than your max-risk-per-trade setting.",
  },
  POOR_RR: {
    severity: "warning",
    kind: "rule",
    title: "Planned R:R below 1",
    advice:
      "Target closer than stop: you need a win rate above 50% just to break even before fees.",
  },
  LOSS_BEYOND_STOP: {
    severity: "serious",
    kind: "rule",
    title: "Lost more than planned",
    advice:
      "The price loss (before fees) exceeded the planned risk by >10%: the stop was moved, ignored, or slipped badly.",
  },
  LIQUIDATED: {
    severity: "critical",
    kind: "rule",
    title: "Liquidated",
    advice:
      "The exchange force-closed this position: the stop (if any) was below the liquidation price, or there was none. Size so your stop sits well before liquidation.",
  },
  HIGH_LEVERAGE: {
    severity: "serious",
    kind: "rule",
    title: "Leverage above 20x",
    advice: "Liquidation sits within ~5% of entry or less.",
  },
  REVENGE: {
    severity: "warning",
    kind: "heuristic",
    title: "Possible revenge trade",
    advice:
      "Opened within 15 min of a losing close with >20% larger size. Heuristic — may have a legitimate reason.",
  },
  OVERTRADING: {
    severity: "warning",
    kind: "heuristic",
    title: "Overtrading day",
    advice:
      "More than 10 entries in one day. Heuristic — depends on your strategy.",
  },
};

export const REVENGE_WINDOW_MS = 15 * 60 * 1000;
export const OVERTRADE_LIMIT = 10;
export const HIGH_LEVERAGE = 20;

const mk = (code: IssueCode, detail: string): Issue => ({
  code,
  severity: ISSUE_INFO[code].severity,
  title: ISSUE_INFO[code].title,
  detail,
});

export function analyseDiscipline(
  trades: Trade[],
  flows: CashFlow[],
  opts: { startingBalance: number | undefined; maxRiskPct: number },
): Map<string, Issue[]> {
  const out = new Map<string, Issue[]>();
  // risk-% checks need a real balance; without one they are skipped rather than measured against a made-up number
  const ledger =
    opts.startingBalance === undefined
      ? undefined
      : buildLedger(trades, flows, opts.startingBalance);
  const closed = trades.filter((t) => t.exits.length > 0);
  const perDay = new Map<string, number>();
  for (const t of trades)
    perDay.set(dayKey(t.entryTime), (perDay.get(dayKey(t.entryTime)) ?? 0) + 1);

  for (const t of trades) {
    const list: Issue[] = [];
    if (t.stopLoss.status === "none")
      list.push(mk("NO_SL", "Risk on this trade was undefined."));
    if (t.stopLoss.status === "unknown")
      list.push(mk("SL_UNKNOWN", "Not in the imported data."));
    if (t.takeProfit.status === "none")
      list.push(mk("NO_TP", "Planned risk:reward can't be calculated."));
    if (t.takeProfit.status === "unknown")
      list.push(mk("TP_UNKNOWN", "Not in the imported data."));

    const risk = plannedRisk(t);
    const eq = ledger ? equityBefore(ledger, t.entryTime) : 0;
    if (risk !== undefined && eq > 0) {
      const pctRisk = (risk / eq) * 100;
      if (pctRisk > opts.maxRiskPct + 1e-9)
        list.push(
          mk(
            "RISK_TOO_HIGH",
            `Risked ${pctRisk.toFixed(2)}% of $${eq.toFixed(0)} equity (limit ${opts.maxRiskPct}%).`,
          ),
        );
    }

    const rr = plannedRR(t);
    if (rr !== undefined && rr < 1)
      list.push(mk("POOR_RR", `Planned R:R was 1:${rr.toFixed(2)}.`));

    // compare like with like: planned risk is a price distance, so measure the price loss (gross, before
    // fees and funding). Fees on a tight stop can exceed 10% of the risk without the stop having moved.
    const g = grossPnl(t);
    if (risk !== undefined && g !== undefined && g < 0 && -g > risk * 1.1) {
      list.push(
        mk(
          "LOSS_BEYOND_STOP",
          `Lost ${(-g / risk).toFixed(2)}R on price (before fees) against a planned 1R.`,
        ),
      );
    }

    const liq = t.exits.filter((e) => e.kind === "liquidation");
    if (liq.length)
      list.push(
        mk(
          "LIQUIDATED",
          `Force-closed at ${liq.map((e) => e.price).join(", ")}.`,
        ),
      );

    if (t.leverage && t.leverage > HIGH_LEVERAGE)
      list.push(mk("HIGH_LEVERAGE", `${t.leverage}x leverage.`));

    // revenge: the most recent trade closed (fully or partially) at a loss within the window before this entry
    let prev: Trade | undefined;
    for (const c of closed) {
      if (c.id === t.id) continue;
      const ct = closeTime(c);
      if (
        ct <= t.entryTime &&
        t.entryTime - ct <= REVENGE_WINDOW_MS &&
        (!prev || ct > closeTime(prev))
      )
        prev = c;
    }
    if (prev && realizedNet(prev) < 0 && notional(t) > notional(prev) * 1.2) {
      const mins = Math.round((t.entryTime - closeTime(prev)) / 60000);
      list.push(
        mk(
          "REVENGE",
          `Opened ${mins} min after a ${prev.symbol} loss with ${(notional(t) / notional(prev)).toFixed(1)}× the size.`,
        ),
      );
    }

    const dayCount = perDay.get(dayKey(t.entryTime)) ?? 0;
    if (dayCount > OVERTRADE_LIMIT)
      list.push(mk("OVERTRADING", `${dayCount} entries that day.`));

    out.set(t.id, list);
  }
  return out;
}

export { isClosed };
