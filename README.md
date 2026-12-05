# Trade Journal

A crypto trading journal and market dashboard that runs entirely in your browser. Trades live in IndexedDB on your machine; market data comes from public, keyless APIs (Binance, CoinGecko, Jupiter). There is no server, no account and no tracking.

**Live demo: <https://trade-journal.bodycrafters65.workers.dev>** (click "Load demo data" on the dashboard to explore with synthetic data)

![Dashboard with demo trades](docs/screenshots/dashboard.png)

> Not financial advice. Liquidation levels are model estimates, not exchange data. Read [the model's assumptions](docs/LIQUIDATION-MODEL.md) before acting on them.

## What it does

**Journal**
- Log trades by hand or import CSVs: one row per trade, raw exchange fills (Binance- and Hyperliquid-style, rebuilt into positions with partial exits, flips and hedge mode) or a Jupiter Perps export.
- P&L net of entry fees, exit fees and funding; win rate, profit factor, expectancy and R-multiples over fully closed trades only.
- Time-weighted return and drawdown, so deposits and withdrawals never count as profit or loss.
- Discipline checks: no stop, risk over your per-trade limit, R:R below 1, price loss beyond the stop, leverage over 20×. Heuristics (revenge trading, overtrading) are labelled as heuristics.
- **Your edge**: results by coin, side, weekday, hour, holding time and leverage. Groups under 10 trades are never called best or worst.

**Wallet** (Solana, read-only, public address only)
- Live Jupiter Perps positions with liquidation distance and a stop-loss check.
- Spot holdings valued at Jupiter prices, with an on-chain risk check per token (mint/freeze authority, holder concentration, fake tickers).
- Perps history synced into the journal through the same importer as the CSV export.

**Markets**
- Live charts with drawing tools; local order book synced from Binance's diff stream.
- Estimated liquidation map and **Liquidation field**: each coin's largest estimated cluster against how often price actually reached that distance in 24h.
- **Crowding**: funding vs 24h open-interest change across the top 40 Binance perps.
- **Squeeze risk**: walk-forward-tested model that only shows a probability when it beats the base rate out of sample. On BTC today it doesn't, so the page shows base rates.

**Risk calculator**: position size from a fixed dollar risk, fees included, drawn over the estimated liquidation map.

**Canvas**: an infinite board with Markdown cards, live trade and coin cards, images and freehand ink. Saves to IndexedDB, exports to JSON Canvas (`.canvas`, Obsidian's format).

| Risk calculator | Liquidation map |
|---|---|
| ![Risk calculator](docs/screenshots/risk.png) | ![Liquidation map](docs/screenshots/liquidations.png) |

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # 117 unit tests (vitest)
npm run build      # static site in ./out: host it on any static host
npx wrangler deploy   # publish ./out to Cloudflare (config in wrangler.jsonc)
```

Node 20+. No API keys or environment variables.

## How the numbers are made

Every figure is labelled **observed** (read from your journal or a feed), **estimated** (a model with stated assumptions) or **inferred** (a forecast, shown only if it beat simple baselines out of sample).

- [docs/METHODOLOGY.md](docs/METHODOLOGY.md): every formula: P&L, fees, funding, TWR, drawdown, sizing, order-book sync, squeeze backtest.
- [docs/LIQUIDATION-MODEL.md](docs/LIQUIDATION-MODEL.md): the liquidation model's eight assumptions, their likely errors and how to validate it.
- [docs/AUDIT.md](docs/AUDIT.md): problems found in earlier versions and how each was fixed.

## Data sources and terms

All requests go from your browser straight to the provider. Nothing is cached on or re-served from a server.

| Provider | Used for | Notes |
|---|---|---|
| Binance (api / fapi) | Candles, order book, open interest, funding, long/short ratio | Futures endpoints are geo-blocked in some countries (e.g. the US); pages then show an error rather than substitute data. |
| CoinGecko free API | Top coins by market cap | "Powered by CoinGecko" link shown, as its API terms require. About one refresh a minute. |
| Jupiter (lite-api, perps-api) | Wallet prices, token data, perps positions | Keyless rate limits apply. |
| PublicNode Solana RPC | Wallet transaction history | Free; a faster RPC URL can be set in Settings. |

Each provider's own terms govern its data.

## Layout

```
src/core/      pure TypeScript: no React, network or storage; all unit-tested
  journal/     schema (zod), P&L, account stats (TWR), discipline rules, CSV/fills/Jupiter import, demo data
  risk/        position sizing
  market/      order-book sync, liquidation estimate, crowding
  live/        Jupiter positions and wallet valuation
  wallet/      transaction decoding, token risk
  stats/       logistic regression, Brier/AUC/calibration, block bootstrap
  squeeze/     daily dataset, event labels, walk-forward backtest
  canvas/      board model, JSON Canvas import/export
src/data/      API clients (REST + websocket), validated with zod
src/storage/   Dexie (IndexedDB) schema and migrations
src/app/       pages (Next.js App Router, static export)
src/components UI (shadcn/ui on Base UI, Tailwind v4, Recharts, TradingView Lightweight Charts™, React Flow)
```

Stack: Next.js 16, TypeScript, Tailwind CSS 4, shadcn/ui, Recharts, Lightweight Charts, React Flow, Dexie, Zod, PapaParse, Vitest.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Changes to financial code need a test with a hand-computed expected value.

## License

[AGPL-3.0-only](LICENSE). If you run a modified version as a public website, you must publish your changes. Third-party notices are in [NOTICE](NOTICE). Charts by [TradingView Lightweight Charts™](https://www.tradingview.com/).
