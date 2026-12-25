/** One executed order, from the history list or a day's trades. */
export interface TradeRow {
  id: number | string | null;
  time: string;
  symbol: string;
  side: string;
  source: string;
  state?: string;
  size: number | null;
  price: number | null;
  cashflow: number | null;
  gross: number | null;
  fees: number | null;
  net: number | null;
}

export type TradeGroup<T extends TradeRow> = TradeRow & { key: string; kind: "Straddle" | "Strangle" | null; legs: T[]; sizeLabel: string };

export function parseOptionSymbol(symbol: string) {
  const m = symbol.match(/^([CP])-([A-Z0-9]+)-([0-9.]+)-([0-9A-Za-z]+)$/);
  return m ? { kind: m[1] as "C" | "P", underlying: m[2], strike: m[3], expiry: m[4] } : null;
}

/** Legs placed by hand arrive seconds apart; legs an algo sends arrive together. */
const PAIR_WINDOW_MS = 60_000;

/**
 * Combines a call and a put of the same underlying, expiry and side that executed within a minute:
 * same strike is a straddle, different strikes a strangle. Everything else stays a single row.
 */
export function groupTrades<T extends TradeRow>(rows: T[]): TradeGroup<T>[] {
  const legs = rows.map((row, index) => ({ row, index, option: parseOptionSymbol(row.symbol), at: Date.parse(row.time) }));
  const pairs = legs.flatMap((call) => call.option?.kind !== "C" ? [] : legs.flatMap((put) => {
    const c = call.option!;
    const p = put.option;
    const gap = Math.abs(call.at - put.at);
    const matches = p?.kind === "P" && p.underlying === c.underlying && p.expiry === c.expiry
      && put.row.side === call.row.side && put.row.state === call.row.state && gap <= PAIR_WINDOW_MS;
    return matches ? [{ call, put, gap, straddle: p.strike === c.strike }] : [];
  })).sort((a, b) => Number(b.straddle) - Number(a.straddle) || a.gap - b.gap);

  const partner = new Map<number, (typeof pairs)[number]>();
  for (const pair of pairs) {
    if (partner.has(pair.call.index) || partner.has(pair.put.index)) continue;
    partner.set(pair.call.index, pair);
    partner.set(pair.put.index, pair);
  }

  return legs.flatMap(({ row, index }): TradeGroup<T>[] => {
    const pair = partner.get(index);
    if (!pair) return [{ ...row, key: `one:${row.id ?? index}`, kind: null, legs: [row], sizeLabel: row.size == null ? "—" : String(row.size) }];
    if (index !== Math.min(pair.call.index, pair.put.index)) return [];
    const [c, p] = [pair.call.row, pair.put.row];
    const { underlying, strike, expiry } = pair.call.option!;
    const sum = (field: "size" | "price" | "cashflow" | "gross" | "fees" | "net") =>
      c[field] == null || p[field] == null ? null : c[field] + p[field];
    return [{
      ...c,
      key: `pair:${c.id}:${p.id}`,
      kind: pair.straddle ? "Straddle" : "Strangle",
      legs: [c, p],
      time: pair.call.at >= pair.put.at ? c.time : p.time,
      symbol: `${underlying}-${pair.straddle ? strike : `${pair.put.option!.strike}/${strike}`}-${expiry}`,
      source: c.source === p.source ? c.source : `${c.source}, ${p.source}`,
      size: sum("size"), sizeLabel: c.size === p.size ? `${c.size} ea` : `${c.size} / ${p.size}`,
      price: sum("price"), cashflow: sum("cashflow"), gross: sum("gross"), fees: sum("fees"), net: sum("net"),
    }];
  });
}
