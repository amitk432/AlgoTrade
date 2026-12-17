import { useEffect, useRef, useState } from "react";
import type { StraddleDayTimelineResponse, StraddleEntryTotals, StraddleTradeRow } from "../../api/backtestApi";
import { downloadCsv } from "../../utils/csv";
import { CustomSelect } from "../ui/CustomSelect";
import { Icon } from "../ui/Icon";
import { Panel, Pill, type Tone } from "../../design/Glass";
import { exitReason } from "../../design/statusReasons";
import "../../design/pages/backtest.css";
import { displayDate } from "../../utils/date";
import { INR_PER_USD, useBacktestCurrency } from "./BacktestCurrency";
import { BTC_ASSET, type StraddleAsset } from "./straddleAsset";
import { TradeProcessModal, type TimelineContext } from "./TradeProcessModal";

export const signedPercent = new Intl.NumberFormat("en-IN", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

export function profitClass(value: string | null | undefined) {
  const amount = Number(value);
  if (amount > 0) return "gain";
  if (amount < 0) return "loss";
}

function ProfitCells({
  amount,
  percent,
}: {
  amount?: string;
  percent?: string | null;
}) {
  const { fromInr } = useBacktestCurrency();
  return (
    <>
      <td className={["num", profitClass(amount)].join(" ")}>
        {amount === undefined ? "—" : fromInr(Number(amount), true)}
      </td>
      <td className={["num", profitClass(percent)].join(" ")}>
        {percent == null ? "—" : signedPercent.format(Number(percent) / 100)}
      </td>
    </>
  );
}

const TRADE_BATCH_SIZE = 30;
const exitReasons: Record<string, string> = {
  stop_loss: "Stop loss",
  take_profit: "Take profit",
  breakeven_stop: "Breakeven SL",
  trailing_stop_loss: "Trailing SL",
  scheduled_exit: "Scheduled exit",
  premium_imbalance: "3× imbalance",
};
const SL_EXIT_REASONS = new Set(["stop_loss", "breakeven_stop", "trailing_stop_loss"]);

function shortIstClock(stamp: string) {
  return stamp.slice(11).split(/[Z+-]/)[0].split(".")[0].slice(0, 5);
}

function estimateDeltaCommissionInr(
  trade: StraddleTradeRow,
  lotSize: number,
  feeBps: number,
): number {
  if (trade.commission_inr != null) return Number(trade.commission_inr);
  const spot = Number(trade.spot_at_entry ?? trade.strike ?? 0);
  if (!(spot > 0) || !(lotSize > 0)) return 0;
  const rate = feeBps > 0 ? feeBps : 1.5;
  const notionalFee = (spot * rate) / 10_000;
  const legs = [
    Number(trade.ce.entry_price),
    Number(trade.pe.entry_price),
    Number(trade.ce.exit_price),
    Number(trade.pe.exit_price),
  ];
  const ptsFee = legs.reduce((acc, px) => acc + (px > 0 ? Math.min(notionalFee, px * 0.1) : 0), 0);
  return ptsFee * (lotSize * 0.001) * INR_PER_USD;
}

function unifiedTradeRows(trades: StraddleTradeRow[], lotSize: number, feeBps: number) {
  return trades.map((trade) => {
    const entryCombined =
      trade.combined_entry_price_usd != null
        ? Number(trade.combined_entry_price_usd)
        : Number(trade.ce.entry_price) + Number(trade.pe.entry_price);
    const exitCombined = Number(trade.ce.exit_price) + Number(trade.pe.exit_price);
    const effectivePnl = Number(trade.net_pnl_inr ?? trade.gross_pnl_inr);
    const grossPnl = Number(trade.gross_pnl_inr);
    const commissionInr = estimateDeltaCommissionInr(trade, lotSize, feeBps);
    return {
      ...trade,
      entry_combined: entryCombined,
      exit_combined: exitCombined,
      effective_pnl_inr: effectivePnl,
      gross_num_inr: grossPnl,
      commission_num_inr: commissionInr,
      sl_spot_sort: trade.spot_at_exit != null ? Number(trade.spot_at_exit) : undefined,
      return_num: trade.return_pct == null ? undefined : Number(trade.return_pct),
      strike_num: trade.strike == null ? undefined : Number(trade.strike),
      entry_spot_num: trade.spot_at_entry == null ? undefined : Number(trade.spot_at_entry),
    };
  });
}

type UnifiedTradeRow = ReturnType<typeof unifiedTradeRows>[number];
type SortValue = (row: UnifiedTradeRow) => number | string | undefined;

const tradeColumns: [string, SortValue, boolean?][] = [
  ["Timestamp", (row) => row.ce.entry_ist],
  ["Strike", (row) => row.strike_num, true],
  ["Entry Spot", (row) => row.entry_spot_num, true],
  ["SL Spot", (row) => row.sl_spot_sort, true],
  ["Exit / Hold", (row) => (row.exit_reason ? exitReasons[row.exit_reason] : undefined)],
  ["SL / TP", () => undefined],
  ["Entry (CE / PE)", (row) => row.entry_combined, true],
  ["Exit (CE / PE)", (row) => row.exit_combined, true],
  ["Delta Fee", (row) => row.commission_num_inr, true],
  ["P&L", (row) => row.effective_pnl_inr, true],
  ["Return", (row) => row.return_num, true],
  ["Process", () => undefined],
];

export function DailyTrades({
  trades,
  entryTotals,
  totalPnl,
  totalPercent,
  totalCommissionInr,
  hasCosts,
  timelineContext,
  asset = BTC_ASSET,
  loadTimeline,
}: {
  trades: StraddleTradeRow[];
  entryTotals?: StraddleEntryTotals;
  totalPnl: string;
  totalPercent?: string | null;
  totalCommissionInr?: string;
  hasCosts: boolean;
  timelineContext: TimelineContext;
  asset?: StraddleAsset;
  loadTimeline?: (row: StraddleTradeRow, signal: AbortSignal) => Promise<StraddleDayTimelineResponse>;
}) {
  const { currency, fromUsd, fromInr, thresholdFromUsd } = useBacktestCurrency();
  const [limit, setLimit] = useState(TRADE_BATCH_SIZE);
  const [sort, setSort] = useState({ column: 0, ascending: true });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({ reason: "", outcome: "" });
  const [modalTrade, setModalTrade] = useState<UnifiedTradeRow | null>(null);
  const { reason, outcome } = filters;
  const filterCount = Object.values(filters).filter(Boolean).length;
  const more = useRef<HTMLButtonElement>(null);
  const getSortValue = tradeColumns[sort.column][1];
  const allUnified = unifiedTradeRows(
    trades,
    Number(timelineContext.lot_size) || 100,
    Number(timelineContext.fee_bps ?? 1.5),
  );
  const rows = allUnified
    .filter((row) =>
      (!reason || row.exit_reason === reason) &&
      (!outcome || String(Math.sign(row.effective_pnl_inr)) === outcome)
    )
    .sort((left, right) => {
      const a = getSortValue(left);
      const b = getSortValue(right);
      if (a == null || b == null) return Number(a == null) - Number(b == null);
      const order = typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b));
      return sort.ascending ? order : -order;
    });
  const hasMore = limit < rows.length;
  const visibleRows = rows.slice(0, limit);
  const computedTotalCommInr =
    totalCommissionInr != null
      ? Number(totalCommissionInr)
      : allUnified.reduce((sum, r) => sum + r.commission_num_inr, 0);

  function updateFilter(field: keyof typeof filters, value: string) {
    setFilters((current) => ({ ...current, [field]: value }));
    setLimit(TRADE_BATCH_SIZE);
  }

  useEffect(() => {
    if (!more.current || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        setLimit((count) => count + TRADE_BATCH_SIZE);
      }
    });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [limit, hasMore]);

  return (
    <Panel
      id="straddle-trades-heading"
      className="bt-tradelog"
      title={`Trade log (${rows.length})`}
      subtitle={`One consolidated row per trade (IST) with CE & PE premiums, entry & SL ${asset.label} spot and Delta Exchange commission. Open Process on any row for the full replay graphs.`}
      action={
          <>
            <button
              className="secondary pill-btn"
              type="button"
              aria-expanded={filtersOpen}
              aria-controls="trade-filters"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              Filter{filterCount > 0 && ` (${filterCount})`}
            </button>
            <button
              type="button"
              className="secondary pill-btn"
              disabled={!rows.length}
              title="Exports the filtered rows in the current sort order"
              onClick={() =>
                downloadCsv(
                  rows.map((row) => ({
                    date: row.date,
                    entry_ist: row.ce.entry_ist,
                    exit_ist: row.ce.exit_ist,
                    strike: row.strike ?? "",
                    [`entry_${asset.label.toLowerCase()}_spot`]: row.spot_at_entry ?? "",
                    [`sl_exit_${asset.label.toLowerCase()}_spot`]: row.spot_at_exit ?? "",
                    sl_lower_spot: row.sl_lower_spot ?? "",
                    sl_upper_spot: row.sl_upper_spot ?? "",
                    holding_minutes: row.holding_minutes ?? "",
                    exit_reason: row.exit_reason ?? "",
                    sl_trigger_premium_usd: row.initial_sl_premium ?? "",
                    tp_target_premium_usd: row.tp_target_premium ?? "",
                    protected_sl_premium_usd: row.protected_sl_premium ?? "",
                    hard_sl_gross_pnl_usd: row.initial_sl_usd ?? "",
                    tp_gross_pnl_usd: row.take_profit_usd ?? "",
                    protected_sl_gross_pnl_usd: row.protected_sl_usd ?? "",
                    tp_enabled_at_exit: row.tp_enabled_at_exit ?? "",
                    ce_entry_usd: row.ce.entry_price,
                    pe_entry_usd: row.pe.entry_price,
                    combined_entry_usd: row.entry_combined.toFixed(2),
                    ce_exit_usd: row.ce.exit_price,
                    pe_exit_usd: row.pe.exit_price,
                    combined_exit_usd: row.exit_combined.toFixed(2),
                    delta_commission_inr: row.commission_num_inr.toFixed(2),
                    gross_pnl_inr: row.gross_pnl_inr,
                    net_pnl_inr: row.net_pnl_inr ?? row.gross_pnl_inr,
                    return_pct: row.return_pct ?? "",
                  })),
                  asset.label === "BTC" ? "straddle-trades.csv" : `${asset.csvPrefix}-trades.csv`,
                )
              }
            >
              <Icon name="download" width="16" height="16" /> Export CSV
            </button>
          </>
        }
    >
      <div id="trade-filters" className="inline-form" hidden={!filtersOpen}>
        <label>
          Exit reason
          <CustomSelect
            ariaLabel="Filter by exit reason"
            value={reason}
            onChange={(val) => updateFilter("reason", val)}
            options={[
              { value: "", label: "All exit reasons" },
              ...Object.entries(exitReasons).map(([value, label]) => ({ value, label })),
            ]}
          />
        </label>
        <label>
          Outcome
          <CustomSelect
            ariaLabel="Filter by outcome"
            value={outcome}
            onChange={(val) => updateFilter("outcome", val)}
            options={[
              { value: "", label: "All results" },
              { value: "1", label: "Profit" },
              { value: "-1", label: "Loss" },
              { value: "0", label: "Breakeven" },
            ]}
          />
        </label>
        {filterCount > 0 && (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setFilters({ reason: "", outcome: "" });
              setLimit(TRADE_BATCH_SIZE);
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <div className="scroll" role="region" aria-label="Trade log table" tabIndex={0}>
        <table aria-labelledby="straddle-trades-heading">
          <thead>
            <tr>
              {tradeColumns.map(([label, , isNum], column) => (
                <th
                  key={label}
                  scope="col"
                  className={isNum ? "num" : undefined}
                  aria-sort={sort.column === column ? (sort.ascending ? "ascending" : "descending") : undefined}
                >
                  {label === "Process" || label === "SL / TP" ? (
                    label === "SL / TP" ? (asset.label === "Gold" ? "SL / TP (gross P&L)" : "SL / TP (premium)") : label
                  ) : (
                    <button
                      type="button"
                      className="sort"
                      onClick={() => {
                        setSort({ column, ascending: column !== sort.column || !sort.ascending });
                        setLimit(TRADE_BATCH_SIZE);
                      }}
                    >
                      {label === "P&L" ? `${hasCosts ? "Net " : ""}P&L (${currency})` : label}
                      <span aria-hidden="true">
                        {sort.column === column ? (sort.ascending ? "↑" : "↓") : "↕"}
                      </span>
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const exitDifferentDate = row.ce.exit_ist.slice(0, 10) !== row.date;
              const isSlExit = Boolean(row.exit_reason && SL_EXIT_REASONS.has(row.exit_reason));
              return (
                <tr key={row.ce.entry_ist + row.date}>
                  <td>
                    <strong><time dateTime={row.date}>{displayDate(row.date)}</time></strong>
                    <small className="sub">
                      {shortIstClock(row.ce.entry_ist)} →{" "}
                      {exitDifferentDate ? `${displayDate(row.ce.exit_ist.slice(0, 10))} ` : ""}
                      {shortIstClock(row.ce.exit_ist)}
                    </small>
                  </td>
                  <td className="num">
                    <strong>{row.strike == null ? "—" : fromUsd(Number(row.strike))}</strong>
                  </td>
                  <td className="num">{row.spot_at_entry == null ? "—" : fromUsd(Number(row.spot_at_entry))}</td>
                  <td className="num">
                    {row.spot_at_exit != null ? (
                      <>
                        <strong>{fromUsd(Number(row.spot_at_exit))}</strong>
                        <small className="sub">
                          {isSlExit ? (row.exit_reason ? exitReasons[row.exit_reason] : "SL Trigger") : "Exit Spot"}
                          {row.sl_lower_spot && row.sl_upper_spot
                            ? ` · SL ${fromUsd(Number(row.sl_lower_spot))}–${fromUsd(Number(row.sl_upper_spot))}`
                            : ""}
                        </small>
                      </>
                    ) : row.sl_lower_spot && row.sl_upper_spot ? (
                      `${fromUsd(Number(row.sl_lower_spot))}–${fromUsd(Number(row.sl_upper_spot))}`
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <Pill tone={exitTone(row.exit_reason, isSlExit)} reason={exitReason(row.exit_reason, row.spot_at_exit != null ? `Spot at exit ${fromUsd(Number(row.spot_at_exit))}.` : undefined)}>
                      {row.exit_reason ? exitReasons[row.exit_reason] : "—"}
                    </Pill>
                    <small className="sub">
                      {row.holding_minutes == null
                        ? "—"
                        : `${Math.floor(row.holding_minutes / 60)}h ${row.holding_minutes % 60}m`}
                    </small>
                  </td>
                  <td>
                    <div>SL {thresholdFromUsd(row.initial_sl_premium ?? row.initial_sl_usd)}</div>
                    {(row.protected_sl_premium ?? row.protected_sl_usd) != null && <div>Protected SL {thresholdFromUsd(row.protected_sl_premium ?? row.protected_sl_usd)}</div>}
                    <div>TP {thresholdFromUsd(row.tp_target_premium ?? row.take_profit_usd)}{row.tp_enabled_at_exit === false ? " (paused)" : ""}</div>
                  </td>
                  <td className="num">
                    <strong>{fromUsd(row.entry_combined)}</strong>
                    <small className="sub">
                      CE {fromUsd(Number(row.ce.entry_price))} · PE {fromUsd(Number(row.pe.entry_price))}
                    </small>
                  </td>
                  <td className="num">
                    <strong>{fromUsd(row.exit_combined)}</strong>
                    <small className="sub">
                      CE {fromUsd(Number(row.ce.exit_price))} · PE {fromUsd(Number(row.pe.exit_price))}
                    </small>
                  </td>
                  <td className="num">{fromInr(row.commission_num_inr)}</td>
                  <td className={["num", profitClass(String(row.effective_pnl_inr))].join(" ")}>
                    <strong>{fromInr(row.effective_pnl_inr, true)}</strong>
                    {hasCosts && row.net_pnl_inr != null && (
                      <small className="sub">Gross {fromInr(row.gross_num_inr, true)}</small>
                    )}
                  </td>
                  <td className={["num", profitClass(row.return_pct)].join(" ")}>
                    {row.return_pct == null ? "—" : signedPercent.format(Number(row.return_pct) / 100)}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="secondary pill-btn"
                      onClick={() => setModalTrade(row)}
                    >
                      <Icon name="activity" width="14" height="14" /> Process
                    </button>
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={tradeColumns.length}>No trades match these filters.</td></tr>}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={6}>Backtest total ({allUnified.length} trades)</th>
              <td className="num">
                {entryTotals && (
                  <>
                    <strong>{fromUsd(Number(entryTotals.combined_usd))}</strong>
                    <small className="sub">{fromUsd(Number(entryTotals.credit_usd))} credit</small>
                  </>
                )}
              </td>
              <td />
              <td className="num">
                <strong>{fromInr(computedTotalCommInr)}</strong>
                <small className="sub">Delta fees</small>
              </td>
              <ProfitCells amount={totalPnl} percent={totalPercent} />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="pagination">
        <span role="status">Showing {visibleRows.length} of {rows.length} trades</span>
        {hasMore && (
          <button type="button" className="secondary" ref={more} onClick={() => setLimit((count) => count + TRADE_BATCH_SIZE)}>
            Show more
          </button>
        )}
      </div>

      {modalTrade && (
        <TradeProcessModal
          date={modalTrade.date}
          entryIst={modalTrade.ce.entry_ist}
          timelineContext={timelineContext}
          hasCosts={hasCosts}
          asset={asset}
          loadTimeline={loadTimeline ? (signal) => loadTimeline(modalTrade, signal) : undefined}
          onClose={() => setModalTrade(null)}
        />
      )}
    </Panel>
  );
}

function exitTone(reason: string | null | undefined, isSlExit: boolean): Tone {
  if (reason === "stop_loss") return "loss";
  if (reason === "take_profit") return "gain";
  if (isSlExit) return "warn";
  return reason ? "info" : "neutral";
}
