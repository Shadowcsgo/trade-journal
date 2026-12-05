"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  FileUp,
  Download,
  CheckCircle2,
  XCircle,
  OctagonAlert,
  HelpCircle,
} from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { db, newId, useTrades } from "@/storage/db";
import {
  CSV_TEMPLATE,
  IMPORT_FIELDS,
  fingerprint,
  guessMapping,
  importRows,
  parseCsvText,
  type ColumnMapping,
  type ImportField,
  type ParsedCsv,
} from "@/core/journal/csv";
import { netPnl, status } from "@/core/journal/pnl";
import { isJupiterExport, jupiterToFills } from "@/core/journal/jupiter";
import {
  FILL_FIELDS,
  fillsToTrades,
  guessFillMapping,
  parseFillRows,
  type FillField,
  type FillMapping,
} from "@/core/journal/fills";
import { dateTime, money, price, pnlClass } from "@/lib/format";
import { cn } from "@/lib/utils";

const selectCls =
  "h-8 w-full rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export default function ImportPage() {
  const router = useRouter();
  const existing = useTrades();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string>();
  const [csv, setCsv] = useState<ParsedCsv>();
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [fillMapping, setFillMapping] = useState<FillMapping>({});
  const [mode, setMode] = useState<"positions" | "fills" | "jupiter">(
    "positions",
  );
  const [dragging, setDragging] = useState(false);

  async function load(file: File) {
    try {
      const parsed = parseCsvText(await file.text());
      if (!parsed.rows.length) throw new Error("no data rows");
      setCsv(parsed);
      setFileName(file.name);
      const pm = guessMapping(parsed.headers);
      const fm = guessFillMapping(parsed.headers);
      setMapping(pm);
      setFillMapping(fm);
      // a file with a plain "price" column and no entry/exit prices is almost certainly a fills export
      setMode(
        isJupiterExport(parsed.headers)
          ? "jupiter"
          : !pm.entryPrice && fm.price && fm.side && fm.time
            ? "fills"
            : "positions",
      );
    } catch (e) {
      toast.error(`Couldn't read ${file.name}: ${(e as Error).message}`);
    }
  }

  const result = useMemo(() => {
    if (!csv) return undefined;
    if (mode === "positions")
      return {
        ...importRows(csv.rows, mapping, newId),
        warnings: [] as string[],
      };
    if (mode === "jupiter") {
      const j = jupiterToFills(csv.rows);
      const rebuilt = fillsToTrades(j.fills, newId);
      return {
        trades: rebuilt.trades,
        errors: [...j.errors, ...rebuilt.errors],
        warnings: [...j.warnings, ...rebuilt.warnings],
        rowCount: csv.rows.length,
      };
    }
    const parsed = parseFillRows(csv.rows, fillMapping);
    const rebuilt = fillsToTrades(parsed.fills, newId);
    return {
      trades: rebuilt.trades,
      errors: [...parsed.errors, ...rebuilt.errors],
      warnings: [...parsed.warnings, ...rebuilt.warnings],
      rowCount: csv.rows.length,
    };
  }, [csv, mapping, fillMapping, mode]);
  const existingKeys = useMemo(
    () => new Set((existing ?? []).map(fingerprint)),
    [existing],
  );
  const fresh =
    result?.trades.filter((t) => !existingKeys.has(fingerprint(t))) ?? [];
  const dupes = (result?.trades.length ?? 0) - fresh.length;
  const count = (pred: (t: (typeof fresh)[number]) => boolean) =>
    fresh.filter(pred).length;
  const fields: readonly { key: string; label: string; required: boolean }[] =
    mode === "positions" ? IMPORT_FIELDS : mode === "fills" ? FILL_FIELDS : [];
  const currentMap: Record<string, string | undefined> =
    mode === "positions" ? mapping : mode === "fills" ? fillMapping : {};
  const missingRequired = fields.filter(
    (f) => f.required && !currentMap[f.key],
  );

  async function doImport() {
    await db.trades.bulkPut(fresh);
    toast.success(`Imported ${fresh.length} trades`);
    router.push("/");
  }

  function downloadTemplate() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([CSV_TEMPLATE], { type: "text/csv" }),
    );
    a.download = "trade-journal-template.csv";
    a.click();
  }

  return (
    <>
      <PageHeader
        title="Import trade history"
        description="Parsed in your browser — the file never leaves this device. Check the column mapping before importing."
        actions={
          <Button variant="outline" onClick={downloadTemplate}>
            <Download /> CSV template
          </Button>
        }
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files[0];
          if (f) load(f);
        }}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "grid cursor-pointer place-items-center rounded-xl border border-dashed bg-card/50 px-6 py-10 text-center transition-colors hover:bg-card",
          dragging && "border-ring bg-card",
        )}
      >
        <FileUp className="size-7 text-muted-foreground" />
        <p className="mt-2 text-sm font-medium">
          {fileName ?? "Drop a CSV file here or click to choose"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {csv
            ? `${csv.rows.length} rows · ${csv.headers.length} columns`
            : "One row per trade, or one row per close with a position ID column."}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) load(f);
            e.target.value = "";
          }}
        />
      </div>

      {csv && result && (
        <div className="mt-4 grid gap-4 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Column mapping</CardTitle>
              <CardDescription>
                Which CSV column holds each field.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <div
                role="group"
                aria-label="File type"
                className="grid grid-cols-3 rounded-lg border p-0.5 text-sm"
              >
                {(
                  [
                    ["positions", "Trades"],
                    ["fills", "Fills"],
                    ["jupiter", "Jupiter Perps"],
                  ] as const
                ).map(([m, l]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={cn(
                      "rounded-md py-1",
                      mode === m ? "bg-accent" : "text-muted-foreground",
                    )}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {mode === "positions"
                  ? "One row per trade, or one row per close grouped by a position ID."
                  : mode === "fills"
                    ? "One row per execution — Binance, Hyperliquid and similar trade-history exports. Positions are rebuilt from the fills."
                    : "Jupiter Perps trade history. Columns are read automatically; each closed position is checked against Jupiter's collateral flows."}
              </p>
              {fields.map((f) => (
                <div
                  key={f.key}
                  className="grid grid-cols-[1fr_1.2fr] items-center gap-2 text-sm"
                >
                  <label
                    htmlFor={`map-${f.key}`}
                    className={cn(
                      f.required && !currentMap[f.key] && "text-destructive",
                    )}
                  >
                    {f.label}
                    {f.required && " *"}
                  </label>
                  <select
                    id={`map-${f.key}`}
                    className={selectCls}
                    value={currentMap[f.key] ?? ""}
                    onChange={(e) =>
                      mode === "positions"
                        ? setMapping((m) => ({
                            ...m,
                            [f.key as ImportField]: e.target.value || undefined,
                          }))
                        : setFillMapping((m) => ({
                            ...m,
                            [f.key as FillField]: e.target.value || undefined,
                          }))
                    }
                  >
                    <option value="">— not in file —</option>
                    {csv.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              <div className="mt-3 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">
                  How stop loss / take profit are read
                </p>
                {mode === "positions" ? (
                  <>
                    <p className="mt-1">
                      Column not mapped → <b>unknown</b> (not a rule break).
                    </p>
                    <p>
                      Column mapped, cell empty → <b>none</b> (flagged: no stop
                      used).
                    </p>
                    <p>
                      Column mapped with a price → <b>set</b>.
                    </p>
                  </>
                ) : (
                  <p className="mt-1">
                    Fills don&apos;t record stops or targets, so every imported
                    trade gets <b>unknown</b>. Add the stop you used by editing
                    the trade.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>Preview</CardTitle>
              <CardDescription>
                Validated with the same rules as manual entry. Invalid rows are
                listed, never silently dropped.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-4 flex flex-wrap gap-2 text-sm">
                <Pill tone="ok">
                  <CheckCircle2 className="size-4" /> {fresh.length} ready
                </Pill>
                {dupes > 0 && <Pill>{dupes} already in journal (skipped)</Pill>}
                {result.errors.length > 0 && (
                  <Pill tone="bad">
                    <XCircle className="size-4" /> {result.errors.length}{" "}
                    rejected
                  </Pill>
                )}
                {count((t) => t.stopLoss.status === "none") > 0 && (
                  <Pill tone="bad">
                    <OctagonAlert className="size-4" />{" "}
                    {count((t) => t.stopLoss.status === "none")} with no stop
                    loss
                  </Pill>
                )}
                {count((t) => t.stopLoss.status === "unknown") > 0 && (
                  <Pill>
                    <HelpCircle className="size-4" />{" "}
                    {count((t) => t.stopLoss.status === "unknown")} stop loss
                    unknown
                  </Pill>
                )}
                {count((t) => status(t) === "partial") > 0 && (
                  <Pill>
                    {count((t) => status(t) === "partial")} partially closed
                  </Pill>
                )}
              </div>

              {missingRequired.length > 0 && (
                <p className="mb-3 text-sm text-destructive">
                  Map the required fields:{" "}
                  {missingRequired.map((f) => f.label).join(", ")}.
                </p>
              )}
              {mode === "positions" && !mapping.exitPrice && !mapping.pnl && (
                <p className="mb-3 text-sm text-warning">
                  No exit price or P&L column mapped — every trade will import
                  as open.
                </p>
              )}

              {result.warnings.length > 0 && (
                <div className="mb-3 space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
                  {result.warnings.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
              )}

              {result.errors.length > 0 && (
                <div className="mb-3 max-h-32 overflow-auto rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
                  {result.errors.slice(0, 50).map((e, i) => (
                    <p key={i}>
                      Line {e.rows.join(", ")}: {e.message}
                    </p>
                  ))}
                </div>
              )}

              <div className="max-h-[420px] overflow-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                    <tr className="border-b">
                      {[
                        "Symbol",
                        "Side",
                        "Entry",
                        "Size",
                        "Exits",
                        "SL",
                        "TP",
                        "Opened",
                        "Net P&L",
                        "",
                      ].map((h) => (
                        <th
                          key={h}
                          className="px-2 py-2 font-normal whitespace-nowrap"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.trades.slice(0, 200).map((t) => {
                      const n = netPnl(t);
                      const dup = existingKeys.has(fingerprint(t));
                      const lvl = (l: typeof t.stopLoss) =>
                        l.status === "set"
                          ? price(l.price)
                          : l.status === "none"
                            ? "NONE"
                            : "?";
                      return (
                        <tr
                          key={t.id}
                          className={cn(
                            "border-b last:border-0",
                            dup && "opacity-50",
                          )}
                        >
                          <td className="px-2 py-1.5 font-medium">
                            {t.symbol}
                          </td>
                          <td className="px-2 py-1.5 capitalize">{t.side}</td>
                          <td className="px-2 py-1.5 tabular">
                            {price(t.entryPrice)}
                          </td>
                          <td className="px-2 py-1.5 tabular">{t.quantity}</td>
                          <td className="px-2 py-1.5 tabular">
                            {t.exits.length}
                          </td>
                          <td
                            className={cn(
                              "px-2 py-1.5 tabular",
                              t.stopLoss.status === "none" &&
                                "font-semibold text-[#ff8f8f]",
                              t.stopLoss.status === "unknown" &&
                                "text-muted-foreground",
                            )}
                          >
                            {lvl(t.stopLoss)}
                          </td>
                          <td className="px-2 py-1.5 tabular text-muted-foreground">
                            {lvl(t.takeProfit)}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap tabular">
                            {dateTime(t.entryTime)}
                          </td>
                          <td
                            className={cn("px-2 py-1.5 tabular", pnlClass(n))}
                          >
                            {n === undefined
                              ? status(t)
                              : money(n, { sign: true })}
                          </td>
                          <td className="px-2 py-1.5 text-muted-foreground">
                            {dup ? "duplicate" : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {result.trades.length > 200 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Showing the first 200 of {result.trades.length} trades.
                </p>
              )}

              <div className="mt-4 flex justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setCsv(undefined);
                    setFileName(undefined);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  onClick={doImport}
                  disabled={!fresh.length || missingRequired.length > 0}
                >
                  Import {fresh.length} trades
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}

function Pill({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone?: "ok" | "bad";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-1",
        tone === "ok" && "border-good/40 bg-good/10 text-[#5fd35f]",
        tone === "bad" && "border-critical/50 bg-critical/10 text-[#ff8f8f]",
        !tone && "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}
