import { expect, it } from "vitest";
import { generateDemoTrades } from "./demo";
import { tradeSchema } from "./schema";

it("demo trades are valid and tagged as demo", () => {
  let i = 0;
  const trades = generateDemoTrades(() => `d${i++}`, Date.UTC(2026, 11, 1));
  expect(trades.length).toBeGreaterThan(50);
  for (const t of trades) {
    expect(t.source).toBe("demo");
    expect(() => tradeSchema.parse(t)).not.toThrow();
  }
});
