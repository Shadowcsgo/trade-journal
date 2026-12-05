# Audit — what was wrong in the first version and what changed

The first build compiled, linted and typechecked. These problems were found anyway.

## Mathematical correctness
| # | Problem | Fix |
|---|---|---|
| 1 | Missing SL/TP from an import was treated as "trader used no stop", inflating rule breaks. | Three-state provenance: `set` / `none` / `unknown`. Only `none` is a rule break. |
| 2 | No partial closes: one exit per trade. | `exits[]` per trade; status open / partial / closed; realised P&L per exit. |
| 3 | No deposits or withdrawals. Drawdown and return % ran on raw equity, so a withdrawal counted as a loss. | Cash-flow ledger; time-weighted return index for % return and % drawdown; $ drawdown on cumulative P&L. |
| 4 | Fees were a single lump realised at close. | Entry fee charged at entry; a fee per exit. |
| 5 | Break-even compared to exactly 0 (float noise such as 0.1 + 0.2). | |net| < $0.005. Win rate excludes break-evens, documented. |
| 6 | Risk-limit check ignored deposits made before the trade. | Equity at entry is taken from the full ledger. |
| 7 | Revenge-trade and overtrading checks were presented like rules. | Labelled as heuristics in the UI. |
| 8 | No tests. | 52 unit tests with hand-computed expected values (fees, shorts, partials, flows, break-even, TWR, PF, sizing, parsing, sequencing, look-ahead). |

## Models
| # | Problem | Fix |
|---|---|---|
| 9 | The squeeze "score" used invented weights through a logistic, shown as 0–100 with no validation. | Deleted. Replaced by a walk-forward-tested logistic model with purging, baselines, block-bootstrap intervals and a Bonferroni-corrected display gate. It shows base rates when skill isn't demonstrated (currently: always, for BTC). |
| 10 | The squeeze score mixed 30-day-only series (OI, L/S ratios) that can't be backtested. | Those series are shown as observed context, excluded from the model. |
| 11 | The liquidation estimate silently fell back to volume when OI was missing. | No substitution. Missing OI contributes nothing; coverage is reported; below 90% the estimate isn't drawn. |
| 12 | The liquidation-map heatmap repainted ~40k cells on every mouse move. | Static base canvas plus a crosshair overlay. |

## Data integrity
| # | Problem | Fix |
|---|---|---|
| 13 | The order book was REST polling with no sequence handling; depth beyond the snapshot counted as zero. | Snapshot + diff-stream sync with Binance's update-ID rules, gap/crossed-book resync, reconnect with backoff, staleness watchdog. Unknown depth is shown as unknown. |
| 14 | Demo data was indistinguishable from real trades. | Tagged `demo`, with a persistent notice and a one-click removal. |
| 15 | Model history included today's unfinished daily candle. | Only completed candles are used. |
| 16 | The Tailwind loader config was overwritten during setup, so no utility CSS was generated. | Restored; verified the built CSS contains the utilities. |

## Requirements I'd challenge
- **"Liquidation maps as accurate as CoinGlass."** Nobody outside an exchange sees positions; CoinGlass is also a model, with paid multi-exchange data. With free data the honest product is an *estimate with stated assumptions*, which is what's here. To validate it, record Binance's `forceOrder` stream over weeks, or buy CoinGlass/Hyblock API access.
- **"Historical liquidation events" as a model input.** Not available free over REST any more. Alternative: start recording the live stream now; after a few months it becomes usable.
- **"Order-book depth" as a predictive input.** Book history isn't free, so it can't be backtested. It's shown live only.
- **"Probability of being squeezed in 1–3 days."** The data supports measuring *large moves against a side* relative to volatility. On BTC the model doesn't beat the base rate once multiple testing is accounted for. It's more useful to show that than to show a confident number.

## Resolved in the second pass
- **Static export prefetch 404s (Windows only).** Next.js 16.4 names segment files with `segmentPath.replace(/\//g, ".")`; on Windows the path uses `\`, so it wrote `trades/__next.trades/__PAGE__.txt` instead of `trades/__next.trades.__PAGE__.txt`. `scripts/fix-export-segments.mjs` runs after every build and flattens them; it does nothing on macOS/Linux.
- **Funding payments** are now part of trade P&L (signed per trade; CSV column; form field; storage migration v3).
- **Exchange imports.** Instead of guessing per-exchange presets, the importer accepts raw fills and rebuilds positions (average entry, partial exits, flips, hedge mode). Positions open before the export window, and fees paid in non-USD assets, are flagged, not guessed.
- **Order book × liquidations.** A "±3% range" view shows estimated clusters where they sit (book depth beyond the snapshot stays "unknown"), plus a card with estimated liquidations within ±0.5/1/2/5%. The futures book itself still only reaches ~±0.2% — that's a data limit, not fixed.

## Not covered / next steps
- Funding must be entered or imported; it isn't fetched automatically. Estimating it from Binance's funding history × position size is possible but would be an estimate and should be labelled as such.
- Fill imports assume USD-margined contracts (P&L in quote currency). Coin-margined (inverse) contracts need a different P&L formula.
- The squeeze backtest runs on the main thread (~1–2 s); move it to a Web Worker if more symbols are added.
- Calibration bins are computed but not charted yet.

## Release audit (v0.1.0, Dec 2026)
| # | Problem | Fix |
|---|---|---|
| 17 | "Lost more than planned" compared the **net** loss (after fees) with a planned risk that excludes fees. A trade stopped out exactly at a 0.2% stop with 0.06% fees per side showed 1.6R and was flagged as "stop moved". | Compares the price loss (gross) with planned risk; fees stay visible in net P&L. Regression test added. |
| 18 | The Jupiter import test held rows from a real account export: exact timestamps, sizes and prices, which can be matched on-chain to a wallet. | Dates shifted, USD amounts ×1.36, prices ×0.84. P&L, fee and collateral relations are unchanged, so the same assertions hold. Rule added to CONTRIBUTING.md. |
| 19 | Charts hid the TradingView attribution that the Lightweight Charts license requires; CoinGecko data had no "Powered by CoinGecko" link required by its API terms. | Attribution logo on; CoinGecko link added; NOTICE file lists both. |

Checked with no change needed: P&L, fees, funding, TWR and drawdown (`stats.ts`), fee-inclusive position sizing (loss at stop equals the risk amount exactly), and the linear liquidation formula (within 0.05% of the exact isolated formula from 10× to 100×).
