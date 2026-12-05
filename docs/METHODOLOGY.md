# Methodology

Every number in the app is one of three kinds, and the UI labels which:

| Kind | Meaning | Examples |
|---|---|---|
| **Observed** | Read directly from your journal or a public market feed | Trades, fees, funding rate, open interest, order book |
| **Estimated** | Output of a model with stated, unverifiable assumptions | Liquidation levels |
| **Inferred** | A forecast, only shown if it beat simple baselines out of sample | Squeeze probabilities |

---

## 1. Trading journal (`src/core/journal`)

### Data model
- A **trade** is one position: side, entry price, size, entry time, entry fee, and a list of **exits** (each: price, quantity, time, fee, optional exchange-reported P&L). Several exits = partial closes. Σ exit qty ≤ size; less = still (partially) open.
- **Stop loss / take profit** carry provenance:
  - `set` — a price was recorded
  - `none` — confirmed no level (manual entry, or the import column existed and was empty) → **rule break**
  - `unknown` — the source didn't say (column absent from the CSV) → **data gap, not a rule break**
- **Cash flows**: deposits (+) and withdrawals (−), separate from trading P&L.

### Per-trade formulas
- Gross P&L of an exit = (exit − entry) × qty × (+1 long, −1 short), or the exchange's figure if supplied.
- Net P&L = Σ gross − entry fee − Σ exit fees − funding (+ paid / − received). Defined only once the position is fully closed. Funding is stored as one total per trade and booked at the last exit in the equity curve.
- Break-even: |net| < $0.005 (absorbs float noise such as 0.1 + 0.2 ≠ 0.3).
- Planned risk = |entry − stop| × size (price risk; fees excluded). R-multiple = net ÷ planned risk.

### Trade statistics (fully closed trades only)
- Win rate = wins ÷ (wins + losses). Break-evens are excluded and reported separately.
- Profit factor = Σ winning nets ÷ |Σ losing nets|; ∞ when there are no losses; undefined with no trades.
- Avg win / avg loss; expectancy = mean net per closed trade (break-evens included).
- Fewer than 30 closed trades triggers a "too few trades to conclude" notice.

### Account path (all cash events)
Events, in time order: entry fees, every exit, deposits, withdrawals. At equal timestamps cash flows apply first.
- Equity = starting balance + Σ cash flows + Σ realised P&L.
- **Time-weighted return (TWR)**: each P&L event multiplies an index by (1 + pnl ÷ equity just before). Cash flows don't move the index, so a deposit isn't "profit" and a withdrawal isn't a "loss". Undefined (shown as —) if P&L is realised while equity ≤ 0.
- **Drawdown %** = index ÷ running peak − 1. **Drawdown $** = cumulative P&L − its running peak.

### Discipline checks
Rules (objective): no stop, no target, risk > your max-risk % of equity at entry (cash flows included), planned R:R < 1, price loss > 1.1 × planned risk (gross, before fees: fees are reported separately, not as a moved stop), leverage > 20×.
Heuristics (labelled as such): entry within 15 min of a losing close with > 1.2× the size; > 10 entries in a day.

### CSV import
Two file types.
- **Trades / closes** (`csv.ts`): one row per trade, or per close grouped by a position ID.
- **Fills** (`fills.ts`): one row per execution. Positions are rebuilt the way perp exchanges account for them — adds update a size-weighted average entry; reductions realise (price − average entry at that moment) × qty; an oversized reduction closes the position and opens the opposite side with the remainder (fee split pro-rata); hedge-mode sides are tracked separately. The exchange's realised P&L is used when present. Fills that close positions opened before the export starts (detected by a non-zero realised P&L while flat) are skipped and reported. Fees in non-USD assets are flagged. Stops/targets are `unknown`.

Parsing: number formats (1,234.56 / 1.234,56 / (12.5) / units), sides (long/short/buy/sell), times (ISO, dd/mm/yyyy, unix s/ms). Rows sharing a position-ID are partial closes of one position; inconsistent groups are rejected, never guessed. Invalid rows are listed with line numbers. Re-imports skip identical trades.

---

## 2. Risk calculator (`src/core/risk`)
Size = risk $ ÷ (|entry − stop| + fee% × entry + fee% × stop), so a stop-out loses exactly the risk amount including both fees. Side is inferred from the stop. Liquidation (isolated, single maintenance tier, fees ignored) ≈ entry × (1 ∓ 1/L ± mmr) — an approximation; exchanges use tiered margin. Refuses to size without a stop.

---

## 3. Order book (`src/core/market/orderbook.ts`, `src/data/orderbook-stream.ts`)
Binance's documented local-book procedure:
1. Open the 100 ms diff stream and buffer events.
2. Fetch a REST snapshot (futures 1 000 levels, spot 5 000).
3. Drop events older than the snapshot; the first applied event must bridge it (futures: U ≤ lastUpdateId ≤ u; spot: U ≤ lastUpdateId+1 ≤ u).
4. Then require continuity (futures: pu = previous u; spot: U = previous u + 1).
5. A gap or crossed book (best bid ≥ best ask) → fresh snapshot. Socket closed or silent > 5 s → reconnect with exponential backoff (1 s → 30 s).

**Coverage.** A snapshot only holds the top N levels. Beyond its deepest price, liquidity is **unknown**, not zero: ladder rows there are hatched and depth bands show "beyond depth". On BTC futures, 1 000 levels reach only about ±0.2%; spot reaches further.

**Aggregation.** Bids round down and asks round up into buckets, so the best bid and best ask never share a row.

Resting orders (observed) and estimated liquidations (model) are drawn in separate columns with separate scales.

---

## 4. Liquidation levels — estimated (`src/core/market/liquidation.ts`)
Full list of assumptions, their likely errors and the validation plan: [LIQUIDATION-MODEL.md](LIQUIDATION-MODEL.md).
Observed: futures candles, aggregate open-interest value, long/short **account** ratio.
Assumed: leverage mix (10× 30%, 25× 30%, 50× 25%, 100× 15%), entry at the candle's typical price, OI increases = new positions, OI decreases close positions pro-rata, account ratio ≈ size ratio, isolated margin with 0.4% maintenance.

For each candle: remove levels price traded through; shrink all levels on OI decline; add new levels for OI increases. Candles without an OI snapshot add nothing; coverage is reported, and below 90% the estimate isn't drawn.

**Not validated.** Validation needs historical liquidation prints. Binance no longer serves them over REST, and its live stream is throttled to one event per symbol per second. Collecting that stream over time would allow a partial check.

---

## 5. Squeeze risk — inferred (`src/core/squeeze`)

### Target (fixed before looking at results)
For horizon H ∈ {3, 14, 30} days and today's close C with trailing 30-day daily volatility σ:
- **Longs flushed** = the lowest low over the next H days ≤ C · exp(−1.5 σ √H)
- **Shorts squeezed** = the highest high over the next H days ≥ C · exp(+1.5 σ √H)

These are the price footprint of a squeeze, not liquidations themselves: no free historical liquidation data exists.

### Inputs (multi-year history only)
Funding (24 h and 7 d means), futures premium (3-day mean), 7- and 30-day log returns, 30-day realised vol, log(7 d vol ÷ 30 d vol), distance from the 30-day high/low. Every value is timestamped at or before the day's close; a perturbation test confirms that changing future data leaves earlier features unchanged. Open interest, long/short ratios and taker flow are **shown but excluded**: Binance serves only 30 days of them.

### Model and test
Ridge logistic regression (λ = 2) on features standardised with training statistics. Walk-forward: start after 540 days, refit every 60. **Purge**: a training row's label window must end before the test block (row + H ≤ refit − 1). The model competes against an expanding base rate, a 1-year rolling base rate, and funding alone, all trained under the same purge. Metrics: Brier score, log loss, AUC, Brier skill vs base rate, and calibration.

### Display gate
A probability is shown only if the 0.83% quantile (5% ÷ 6 targets, Bonferroni) of the moving-block-bootstrapped Brier skill (block = max(H, 10) days, 1 000 resamples) is above zero, and the effective sample (test days ÷ H) is at least 30. Otherwise the page shows the historical base rate and the reason.

### Result on BTCUSDT (Dec 2026, 2 642 days)
- Long flushes over 3 and 14 days: positive out-of-sample skill (+2.5%, +7.8%), but not significant after correcting for testing six targets.
- Short squeezes: no skill; at 14 and 30 days the model is worse than the base rate.
- Funding alone: never beats the base rate.

So **today the page shows only base rates**. That's the honest output.
