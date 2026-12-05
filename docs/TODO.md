# To do

## Design (owner feedback, 2 Dec 2026)
- The site isn't clean enough; it needs a real design pass.
- **Squeeze risk page especially:** too much explanation on the page ("explaining to everyone how you did it"). It feels bloated.
  - Keep the methodology, but move it off the main view (a "How this works" link/drawer, or docs/METHODOLOGY.md).
  - Lead with the answer per horizon; tuck backtest tables and caveats behind a toggle.
- The same trim applies to the long explanation cards on the Liquidation map and Order book pages.
- The owner may get design input from elsewhere first — don't start the redesign until asked.

## Importers
- Done: generic trades/closes, generic fills (Binance-style, Hyperliquid-style), Jupiter Perps (tested on a real export, 123/123 closed positions reconciled, 2 after a sign flip).
- Hyperliquid support follows its published export columns (time, coin, dir, px, sz, fee, closedPnl) but hasn't been run on a real export yet.
- Need a real sample export before adding: Bybit, OKX, Drift, MEXC, Bitget. Their columns and P&L conventions differ, and guessing them is how imports fail silently.
- Funding isn't in Jupiter's trade history; borrow fees appear to be included in collateral flows only.
