import { describe, expect, it } from "vitest";
import { decodeTx, summarize, SOL, type RpcTx } from "./activity";
import {
  buildHoldings,
  parseTokenInfos,
  tokenRisk,
  type TokenInfo,
} from "./tokens";
import {
  apiTradesToRows,
  newTrades,
  sameTrade,
  tradesFromApi,
  type ApiTrade,
} from "./perp-sync";
import type { Trade } from "@/core/journal/schema";

const W = "WALLET1111111111111111111111111111111111111";
const FRIEND = "FRIEND1111111111111111111111111111111111111";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function tx(
  p: Partial<RpcTx["meta"]> & {
    keys: string[];
    programs?: string[];
    err?: unknown;
  },
): RpcTx {
  return {
    blockTime: 1_800_000_000,
    meta: {
      err: p.err ?? null,
      fee: 5000,
      preBalances: p.preBalances ?? [],
      postBalances: p.postBalances ?? [],
      preTokenBalances: p.preTokenBalances,
      postTokenBalances: p.postTokenBalances,
    },
    transaction: {
      signatures: ["sig"],
      message: {
        accountKeys: p.keys.map((k) => ({ pubkey: k })),
        instructions: (p.programs ?? ["11111111111111111111111111111111"]).map(
          (programId) => ({ programId }),
        ),
      },
    },
  };
}
const tb = (accountIndex: number, mint: string, owner: string, ui: string) => ({
  accountIndex,
  mint,
  owner,
  uiTokenAmount: { uiAmountString: ui },
});

describe("transaction decoding", () => {
  it("SOL send: change excludes the fee, counterparty is the receiver", () => {
    const d = decodeTx(
      tx({
        keys: [W, FRIEND],
        preBalances: [3e9, 1e9],
        postBalances: [2e9 - 5000, 2e9],
      }),
      W,
    );
    expect(d.kind).toBe("send");
    expect(d.changes).toEqual([{ asset: SOL, delta: -1 }]);
    expect(d.fee).toBeCloseTo(0.000005, 9);
    expect(d.counterparty).toBe(FRIEND);
  });
  it("token receive: counterparty is the owner of the account that lost the tokens", () => {
    const d = decodeTx(
      tx({
        keys: [FRIEND, W, "ata1", "ata2"],
        preBalances: [1e9, 1e9, 0, 0],
        postBalances: [1e9 - 5000, 1e9, 0, 0],
        preTokenBalances: [tb(2, USDC, FRIEND, "100"), tb(3, USDC, W, "5")],
        postTokenBalances: [tb(2, USDC, FRIEND, "40"), tb(3, USDC, W, "65")],
      }),
      W,
    );
    expect(d.kind).toBe("receive");
    expect(d.fee).toBe(0); // the friend paid it
    expect(d.changes).toEqual([{ asset: USDC, delta: 60 }]);
    expect(d.counterparty).toBe(FRIEND);
  });
  it("swap: one asset down, another up; perps program wins over swap", () => {
    const swap = tx({
      keys: [W, "ata"],
      preBalances: [2e9, 0],
      postBalances: [1.5e9 - 5000, 0],
      preTokenBalances: [],
      postTokenBalances: [tb(1, BONK, W, "1000000")],
      programs: ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"],
    });
    expect(decodeTx(swap, W).kind).toBe("swap");
    const perps = {
      ...swap,
      transaction: {
        ...swap.transaction,
        message: {
          ...swap.transaction.message,
          instructions: [
            { programId: "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu" },
          ],
        },
      },
    };
    expect(decodeTx(perps, W).kind).toBe("perps");
  });
  it("summarises flows, kinds, fees and failures", () => {
    const send = decodeTx(
      tx({
        keys: [W, FRIEND],
        preBalances: [3e9, 1e9],
        postBalances: [2e9 - 5000, 2e9],
      }),
      W,
    );
    const failed = decodeTx(
      tx({
        keys: [W],
        preBalances: [1e9],
        postBalances: [1e9 - 5000],
        err: { InstructionError: [0, "x"] },
      }),
      W,
    );
    const s = summarize([send, send, failed]);
    expect(s.byKind.send).toBe(2);
    expect(s.failed).toBe(1);
    expect(s.flows).toEqual([{ asset: SOL, net: -2, inflow: 0, outflow: 2 }]);
    expect(s.counterparties).toEqual([{ address: FRIEND, count: 2 }]);
    expect(s.feesSol).toBeCloseTo(0.000015, 9);
  });
});

const info = (o: Partial<TokenInfo>): TokenInfo =>
  ({ id: "m", name: "T", symbol: "T", ...o }) as TokenInfo;

describe("token risk", () => {
  it("flags a token that copies a major ticker on another mint", () => {
    const fake = tokenRisk(
      info({
        id: "FakeMint111",
        symbol: "USDC",
        isVerified: false,
        liquidity: 1,
      }),
    );
    expect(fake.level).toBe("high");
    expect(fake.flags[0].text).toMatch(/not the real USDC/);
    const real = tokenRisk(
      info({
        id: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        symbol: "USDC",
        isVerified: true,
        liquidity: 1e9,
        audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true },
      }),
    );
    expect(real.flags.some((f) => /not the real/.test(f.text))).toBe(false);
  });
  it("flags active authorities and concentration as high risk", () => {
    const r = tokenRisk(
      info({
        isVerified: true,
        liquidity: 1e7,
        audit: {
          mintAuthorityDisabled: false,
          freezeAuthorityDisabled: true,
          topHoldersPercentage: 12,
        },
      }),
    );
    expect(r.level).toBe("high");
    expect(r.flags[0].text).toMatch(/Mint authority/);
  });
  it("rates a verified, liquid, renounced token low", () => {
    const r = tokenRisk(
      info({
        isVerified: true,
        liquidity: 7e8,
        organicScoreLabel: "high",
        audit: {
          mintAuthorityDisabled: true,
          freezeAuthorityDisabled: true,
          topHoldersPercentage: 0.6,
        },
      }),
    );
    expect(r).toEqual({ level: "low", flags: [] });
  });
  it("marks young tokens and missing data", () => {
    const now = Date.parse("2026-12-04T00:00:00Z");
    const r = tokenRisk(
      info({
        isVerified: true,
        liquidity: 1e7,
        firstPool: { createdAt: "2026-12-01T00:00:00Z" },
      }),
      now,
    );
    expect(r.flags.map((f) => f.text)).toEqual([
      "First traded less than a week ago",
      "No audit data",
    ]);
    expect(tokenRisk(undefined).level).toBe("unknown");
  });
  it("values only liquid, priced tokens and drops malformed entries", () => {
    const infos = new Map(
      parseTokenInfos([
        { id: "a", symbol: "A", usdPrice: 2, liquidity: 1e6 },
        { id: "b", symbol: "B", usdPrice: 1, liquidity: 10 },
        { nope: true },
      ]).map((t) => [t.id, t]),
    );
    const { rows, total } = buildHoldings({ a: 10, b: 1e9, c: 5 }, infos);
    expect(total).toBe(20);
    expect(rows[0]).toMatchObject({ mint: "a", value: 20, share: 1 });
    expect(rows.find((r) => r.mint === "b")?.value).toBeUndefined();
  });
});

// Same two rows as the anonymised CSV fixture in jupiter.test.ts (SOL long, opened then closed by trigger)
const api: ApiTrade[] = [
  {
    positionName: "SOL-PERP",
    side: "long",
    action: "Increase",
    orderType: "Market",
    collateralUsdDelta: "-109.1944",
    price: "60.018",
    size: "1084.3144",
    pnl: null,
    fee: "0.7616",
    liquidationFee: "0.00",
    txHash: "a",
    createdTime: 1_777_277_780,
  },
  {
    positionName: "SOL-PERP",
    side: "long",
    action: "Decrease",
    orderType: "Trigger",
    collateralUsdDelta: "131.0904",
    price: "61.32",
    size: "1084.3144",
    pnl: "23.5416",
    fee: "0.884",
    liquidationFee: "0.00",
    txHash: "b",
    createdTime: 1_777_307_780,
  },
];

describe("perp history sync", () => {
  it("maps API rows to the CSV export's columns", () => {
    const [r] = apiTradesToRows(api);
    expect(r).toMatchObject({
      Asset: "SOL",
      Position: "long",
      "Position change": "Increase",
      "Deposit / Withdraw ($)": "-109.1944",
      "Trade fee ($)": "0.7616",
    });
  });
  it("rebuilds the closed trade with the importer: P&L before fees minus both fees", () => {
    let i = 0;
    const r = tradesFromApi(api, () => `t${i++}`);
    expect(r.errors).toEqual([]);
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t).toMatchObject({ symbol: "SOL-PERP", side: "long" });
    const net =
      t.exits.reduce((s, e) => s + (e.pnl ?? 0) - e.fee, 0) - t.entryFee;
    expect(net).toBeCloseTo(23.5416 - 0.7616 - 0.884, 6);
  });
  it("treats the same position from a CSV in another time zone as a duplicate", () => {
    const [t] = tradesFromApi(api, () => "x").trades;
    const csvCopy: Trade = {
      ...t,
      id: "csv",
      entryTime: t.entryTime - 2 * 3_600_000,
    };
    expect(sameTrade(t, csvCopy)).toBe(true);
    expect(newTrades([t], [csvCopy])).toEqual([]);
    expect(
      newTrades([t], [{ ...csvCopy, entryPrice: t.entryPrice * 1.01 }]),
    ).toHaveLength(1);
  });
});
