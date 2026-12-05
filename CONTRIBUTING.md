# Contributing

Bug reports and pull requests are welcome. This project handles money math, so the bar for changes to `src/core` is a test with a hand-computed expected value.

## Setup

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # vitest, must pass
npm run lint
npm run build    # static export to ./out, must succeed
```

Node 20 or newer. No API keys are needed: every data source is public and keyless.

## Where code goes

- `src/core/` is pure TypeScript: no React, no `fetch`, no storage. All financial and statistical logic lives here, and every file has a `*.test.ts` next to it.
- `src/data/` fetches and validates (zod) external data. Validate every response; never substitute a fallback value for missing data.
- `src/components/`, `src/app/` render. Keep calculations out of components.

## Rules for financial code

1. **Write the expected value by hand** in the test, with the arithmetic in a comment (`// 23.5416 − 0.7616 − 0.884`). Don't compute the expectation with the function under test.
2. **Label every number** as observed, estimated or inferred (see [docs/METHODOLOGY.md](docs/METHODOLOGY.md)). A new model goes in the methodology doc with its assumptions before it goes in the UI.
3. **Missing is not zero.** Unknown stops, missing open interest or unpriced tokens stay unknown and are reported, never filled in.
4. **No look-ahead.** Anything computed for time *t* may only read data timestamped at or before *t*.
5. **New exchange importers need a real export** to test against. Anonymise it first (next section).

## Test fixtures from real accounts

Never commit raw exports, wallet addresses or transaction IDs. Trades on public chains (Jupiter, Hyperliquid, Drift) can be matched to a wallet from timestamp, size and price alone. Before committing a fixture:

- replace transaction IDs and position keys,
- shift every timestamp by an arbitrary offset,
- multiply all USD amounts by one factor and all prices by another (P&L, fees and collateral stay consistent: see `src/core/journal/jupiter.test.ts`).

## Pull requests

- One change per PR, with a sentence on why.
- Update `docs/METHODOLOGY.md` or `docs/LIQUIDATION-MODEL.md` when a formula or assumption changes.
- By contributing you agree your code is released under the project's license, AGPL-3.0-only.

## Not financial advice

Don't add buy/sell signals, price targets or anything phrased as a recommendation. The app measures and estimates; decisions stay with the user.
