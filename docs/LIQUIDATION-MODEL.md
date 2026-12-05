# Liquidation model: assumptions and limits

Every liquidation level in this app is an **estimate**. No exchange publishes where its users' positions would be liquidated, so the app reconstructs plausible levels from public data and a set of assumptions. This page lists every assumption, what it gets wrong, and what would validate it. Code: [`src/core/market/liquidation.ts`](../src/core/market/liquidation.ts) (map), [`src/core/risk/position-size.ts`](../src/core/risk/position-size.ts) (your own trade).

## 1. Your own position (risk calculator)

| Item | Formula used | Exact (isolated, linear, no fees) |
|---|---|---|
| Long liquidation | entry × (1 − 1/L + mmr) | entry × (1 − 1/L) ÷ (1 − mmr) |
| Short liquidation | entry × (1 + 1/L − mmr) | entry × (1 + 1/L) ÷ (1 + mmr) |

The linear form stays within 0.05% of the exact one from 10× to 100× at mmr = 0.4% (100× long: 0.99400 vs 0.99398 of entry). Larger errors come from what the formula leaves out:

- **Tiered maintenance margin.** Exchanges raise mmr with position size. A large position liquidates closer to entry than shown.
- **Cross margin.** With cross margin the whole account balance backs the position, so the real level is further away than shown.
- **Fees and funding.** Accrued funding and the closing fee eat into margin, so the real level drifts closer to entry over the trade's life.
- **Mark vs last price.** Exchanges liquidate on a mark price (index-based); charts show last trade.

Use your exchange's displayed liquidation price for decisions. The calculator's number only warns you when liquidation would come before your stop.

## 2. Market-wide map (Liquidation map, Liquidation field, Canvas coin cards)

### Inputs (observed)

- Binance USDⓈ-M futures candles
- Aggregate open-interest value (USD) per candle
- Top-account long/short **account** ratio

### Assumptions (not observable)

| # | Assumption | Value | Likely error |
|---|---|---|---|
| A1 | Leverage mix of new positions | 10× 30%, 25× 30%, 50× 25%, 100× 15% | Invented from typical retail behaviour. Real mixes vary by coin and over time. |
| A2 | Entry price | Candle's typical price (H + L + C) ÷ 3 | Fills spread across the candle; error grows with candle range and interval. |
| A3 | OI increase = new positions | ΔOI > 0 opens ΔOI of new exposure | Ignores one side closing while another opens in the same candle (net ΔOI hides gross flow). |
| A4 | OI decrease = pro-rata closes | Every live level shrinks by OI₁ ÷ OI₀ | Real closes cluster (profitable or stopped-out positions close first). Liquidations already removed in step 1 also reduce OI, so declines are partly double-counted. |
| A5 | Long/short split | Account ratio ≈ notional ratio; 50/50 when missing | Accounts ≠ size: a few whales can hold most of the notional on the minority side. Missing ratios are counted in `coverage.withRatio`. |
| A6 | Margin mode | Isolated, single 0.4% maintenance tier, no fees | See section 1. |
| A7 | Removal | A level is gone once price trades through it | Positions also close voluntarily before reaching their level (covered only by A4). |
| A8 | One venue | Binance only | Other exchanges hold a large share of OI with different leverage habits. |

### Procedure per candle

1. Remove levels the candle's high/low traded through.
2. ΔOI < 0: shrink every live level pro-rata (A4). ΔOI > 0: add new levels at the typical price (A2), split by side (A5) and leverage (A1).
3. A candle with no OI snapshot within two intervals adds nothing and resets the OI reference. Nothing is interpolated or substituted.
4. Below 90% OI coverage in the displayed window the map isn't drawn.

### What the numbers mean

- **Sizes are relative, not dollars at risk.** They inherit every assumption above. Compare clusters with each other on the same coin, not across coins or with other tools.
- **Liquidation field "touch rate"** is observed: the share of past 24h windows (last 14 days) in which price reached the cluster's distance. It is a historical frequency, not a forecast.

### Validation status: not validated

Validating needs historical liquidation prints at the price level. Binance no longer serves them over REST, and its `forceOrder` stream sends at most one event per symbol per second. Two ways to test the model:

1. Record the `forceOrder` stream for several weeks and check whether recorded liquidations cluster where the map predicted.
2. Compare against a paid source (CoinGlass, Hyblock) over the same window. Those are models too, so agreement shows consistency, not truth.

Until one of these is done, treat the map as a description of where leverage *could* sit under the stated assumptions.
