export function money(
  n: number | undefined,
  opts: { sign?: boolean; currency?: string; compact?: boolean } = {},
) {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const f = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: opts.currency ?? "USD",
    notation: opts.compact ? "compact" : "standard",
    maximumFractionDigits: opts.compact ? 1 : 2,
    minimumFractionDigits: opts.compact ? 0 : 2,
  });
  const s = f.format(Math.abs(n));
  if (n < 0) return `−${s}`;
  if (opts.sign && n > 0) return `+${s}`;
  return s;
}

export function pct(n: number | undefined, digits = 1, sign = false) {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const s = `${Math.abs(n).toFixed(digits)}%`;
  if (n < 0) return `−${s}`;
  if (sign && n > 0) return `+${s}`;
  return s;
}

export function ratio(n: number | undefined, digits = 2) {
  if (n === Infinity) return "∞";
  if (n === undefined || !Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

/** Price formatting that keeps precision for small coins. */
export function price(n: number | undefined) {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 8;
  return n.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: Math.min(2, digits),
  });
}

export function num(n: number | undefined, digits = 4) {
  if (n === undefined || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function dateTime(ts: number | undefined) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("en-GB", {
    year: "2-digit",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Tailwind text color class for a signed number. */
export function pnlClass(n: number | undefined) {
  if (n === undefined || n === 0) return "text-muted-foreground";
  return n > 0 ? "text-profit" : "text-loss";
}
