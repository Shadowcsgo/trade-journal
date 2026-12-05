"use client";

import { useMemo } from "react";
import { useCashFlows, useSettingsState, useTrades } from "@/storage/db";
import { computeStats } from "@/core/journal/stats";
import { analyseDiscipline } from "@/core/journal/discipline";

/** Trades, cash flows, settings, computed stats and discipline issues. */
export function useJournal() {
  const trades = useTrades();
  const flows = useCashFlows();
  const { settings, loaded } = useSettingsState();
  const loading = trades === undefined || flows === undefined || !loaded;
  const list = useMemo(() => trades ?? [], [trades]);
  const cash = useMemo(() => flows ?? [], [flows]);

  const stats = useMemo(
    () => computeStats(list, cash, settings.startingBalance),
    [list, cash, settings.startingBalance],
  );
  const issues = useMemo(
    () =>
      analyseDiscipline(list, cash, {
        startingBalance: settings.startingBalance,
        maxRiskPct: settings.maxRiskPct,
      }),
    [list, cash, settings.startingBalance, settings.maxRiskPct],
  );
  const demoCount = useMemo(
    () => list.filter((t) => t.source === "demo").length,
    [list],
  );

  return {
    trades: list,
    flows: cash,
    settings,
    stats,
    issues,
    loading,
    demoCount,
  };
}
