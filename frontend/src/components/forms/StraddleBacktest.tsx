import { downloadCsv } from "../../utils/csv";
import { displayDate } from "./backtestDate";
import {
  BacktestDisplayCurrency, INR_PER_USD, backtestCurrency, convertBacktestAmount,
  useBacktestCurrency, type Currency,
} from "./BacktestCurrency";
import { PremiumField } from "./PremiumField";
import { formatApproxThresholds, profileThresholds, readThreshold } from "./premiumThresholds";
import { ReplayCalendar } from "./Calendar";
import { scheduledExitTotals } from "./scheduledExitTotals";
import { DataState, InfoTip, Notice, SectionHeading, requestError } from "../ui/Workspace";
import { Icon } from "../ui/Icon";
import { CustomSelect } from "../ui/CustomSelect";
import { CustomTimePicker } from "../ui/TimePicker";
import type { UserProfile } from "../../api/authApi";
import type { AutomationSeed, ReplaySeed } from "../../navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, type FormEvent, useEffect, useRef, useState } from "react";
import {
  backtestConfigTooltip,
  compactBacktestId,
  deleteSavedBacktest,
  getSavedBacktest,
  listSavedBacktests,
  straddleDates,
  straddleEntryReference,
  straddleJob,
  submitStraddleSummary,
  type CompletenessReport,
  type PremiumUnit,
  type PremiumThreshold,
  type StraddleEntryTotals,
  type StraddleSummary,
  type StraddleTradeRow,
} from "../../api/backtestApi";
import { displayDateTime } from "./backtestDate";
import { TradeProcessModal, type TimelineContext } from "./TradeProcessModal";

const RunAnalytics = lazy(() => import("./RunAnalytics").then((module) => ({ default: module.RunAnalytics })));

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const terminalStates = ["SUCCESS", "FAILURE", "REVOKED"];
const signedPercent = new Intl.NumberFormat("en-IN", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

const COST_PRESETS = [
  { value: "1.5|0", label: "Delta Exchange Fee (1.5 bps)" },
  { value: "3|0", label: "Delta Taker Fee (3.0 bps)" },
  { value: "1.5|2", label: "Delta Maker + Slippage (1.5 bps + 2 pts)" },
  { value: "3|5", label: "Delta Taker + Slippage (3 bps + 5 pts)" },
  { value: "0|0", label: "Zero costs (Gross)" },
  { value: "custom", label: "Custom" },
];

function profitClass(value: string | null | undefined) {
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
const sourceLabels: Record<string, string> = {
  ticks: "Delta Ticks",
  hybrid: "Hybrid",
  candles_1m: "1m Candles",
  deribit_ticks: "Deribit Ticks",
};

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
      data_source: trade.data_source ?? "ticks",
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
  ["Entry (CE / PE)", (row) => row.entry_combined, true],
  ["Exit (CE / PE)", (row) => row.exit_combined, true],
  ["Delta Fee", (row) => row.commission_num_inr, true],
  ["P&L", (row) => row.effective_pnl_inr, true],
  ["Return", (row) => row.return_num, true],
  ["Process", () => undefined],
];

function DailyTrades({
  trades,
  entryTotals,
  totalPnl,
  totalPercent,
  totalCommissionInr,
  hasCosts,
  timelineContext,
}: {
  trades: StraddleTradeRow[];
  entryTotals?: StraddleEntryTotals;
  totalPnl: string;
  totalPercent?: string | null;
  totalCommissionInr?: string;
  hasCosts: boolean;
  timelineContext: TimelineContext;
}) {
  const { currency, fromUsd, fromInr } = useBacktestCurrency();
  const [limit, setLimit] = useState(TRADE_BATCH_SIZE);
  const [sort, setSort] = useState({ column: 0, ascending: true });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({ reason: "", outcome: "", source: "" });
  const [modalTrade, setModalTrade] = useState<UnifiedTradeRow | null>(null);
  const { reason, outcome, source } = filters;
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
      (!source || row.data_source === source) &&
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
    <section className="panel" aria-labelledby="straddle-trades-heading">
      <SectionHeading
        id="straddle-trades-heading"
        title={`Trade log (${rows.length})`}
        description={`One consolidated row per trade (IST). Includes CE & PE premiums, Entry & SL BTC Spot, and Delta Exchange commission. Click Process on any row for full 3-minute graphs.`}
        action={
          <>
            <button
              className="secondary"
              type="button"
              aria-expanded={filtersOpen}
              aria-controls="trade-filters"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              Filter{filterCount > 0 && ` (${filterCount})`}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!rows.length}
              title="Exports the filtered rows in the current sort order"
              onClick={() =>
                downloadCsv(
                  rows.map((row) => ({
                    date: row.date,
                    entry_ist: row.ce.entry_ist,
                    exit_ist: row.ce.exit_ist,
                    strike: row.strike ?? "",
                    entry_btc_spot: row.spot_at_entry ?? "",
                    sl_exit_btc_spot: row.spot_at_exit ?? "",
                    sl_lower_spot: row.sl_lower_spot ?? "",
                    sl_upper_spot: row.sl_upper_spot ?? "",
                    holding_minutes: row.holding_minutes ?? "",
                    exit_reason: row.exit_reason ?? "",
                    data_source: row.data_source,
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
                  "straddle-trades.csv",
                )
              }
            >
              <Icon name="download" width="16" height="16" /> Export CSV
            </button>
          </>
        }
      />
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
          Data source
          <CustomSelect
            ariaLabel="Filter by data source"
            value={source}
            onChange={(val) => updateFilter("source", val)}
            options={[
              { value: "", label: "All data sources" },
              { value: "ticks", label: "Delta Ticks" },
              { value: "hybrid", label: "Hybrid (Ticks + 1m)" },
              { value: "candles_1m", label: "1m Candles" },
              { value: "deribit_ticks", label: "Deribit 2020–23 Ticks" },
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
              setFilters({ reason: "", outcome: "", source: "" });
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
                  {label === "Process" ? (
                    label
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
                    <small className="sub">
                      <span className={`source-pill src-${row.data_source}`}>
                        {sourceLabels[row.data_source] ?? row.data_source}
                      </span>
                    </small>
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
                    <span className={`timeline-state-pill ${row.exit_reason === "stop_loss" ? "st-stop_loss" : row.exit_reason === "take_profit" ? "st-take_profit" : isSlExit ? "st-breakeven" : ""}`}>
                      {row.exit_reason ? exitReasons[row.exit_reason] : "—"}
                    </span>
                    <small className="sub">
                      {row.holding_minutes == null
                        ? "—"
                        : `${Math.floor(row.holding_minutes / 60)}h ${row.holding_minutes % 60}m`}
                    </small>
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
              <th scope="row" colSpan={5}>Backtest total ({allUnified.length} trades)</th>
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
          onClose={() => setModalTrade(null)}
        />
      )}
    </section>
  );
}

export default function StraddleBacktest({
  operator = true,
  user,
  completeness,
  seed,
  onAutomate,
  onAiContextChange,
}: {
  operator?: boolean;
  user?: UserProfile | null;
  completeness?: CompletenessReport;
  seed?: ReplaySeed | null;
  onAutomate?: (seed: AutomationSeed) => void;
  onAiContextChange?: (getter: () => Record<string, unknown>) => void;
}) {
  const queryClient = useQueryClient();
  const prefCur: Currency = user?.preferred_currency ?? "USD";
  const prefMult = prefCur === "INR" ? Number(INR_PER_USD) : 1;
  const [currency, setCurrency] = useState<Currency>(prefCur);
  const form = useRef<HTMLFormElement>(null);
  const previousSeed = useRef<ReplaySeed | null>(null);
  const [cachedRun, setCachedRun] = useState<{ backtest_id: string; cached: boolean; result: StraddleSummary } | null>(null);
  const [savedError, setSavedError] = useState("");
  const [activeBacktestId, setActiveBacktestId] = useState("");
  const savedList = useQuery({
    queryKey: ["saved-backtests", "manual"],
    queryFn: () => listSavedBacktests("manual"),
    enabled: operator,
  });
  const { fromUsd, fromInr } = backtestCurrency(currency);
  const dates = useQuery({ queryKey: ["straddle-dates"], queryFn: straddleDates, enabled: operator });

  const [entryTime, setEntryTime] = useState(() => seed?.entry_time ?? "21:30");
  const [exitTime, setExitTime] = useState(() => seed?.exit_time ?? "");
  const [startDate, setStartDate] = useState(() => seed?.start_date ?? "");
  const [endDate, setEndDate] = useState(() => seed?.end_date ?? "");
  const [stopLoss, setStopLoss] = useState(() => seed?.stop_loss ?? profileThresholds(user).stop_loss);
  const [takeProfit, setTakeProfit] = useState(() => seed?.take_profit ?? profileThresholds(user).take_profit);
  const [capitalVal, setCapitalVal] = useState(() => String(Number(seed?.initial_capital_usd ?? user?.default_capital_usd ?? 100) * prefMult));
  const [lotSize, setLotSize] = useState(() => String(seed?.lot_size ?? user?.default_lot_size ?? 100));
  const [selectedDays, setSelectedDays] = useState<number[]>(() => seed?.weekdays?.length ? seed.weekdays : [0, 1, 2, 3, 4, 5, 6]);
  const [costPreset, setCostPreset] = useState(() => {
    const f = Number(seed?.fee_bps ?? 1.5);
    const s = Number(seed?.slippage_points ?? 0);
    return f === 0 && s === 0
      ? "0|0"
      : f === 1.5 && s === 0
        ? "1.5|0"
        : f === 3 && s === 0
          ? "3|0"
          : f === 1.5 && s === 2
            ? "1.5|2"
            : f === 3 && s === 5
              ? "3|5"
              : "custom";
  });
  const [feeBps, setFeeBps] = useState(() => seed?.fee_bps ?? "1.5");
  const [slippagePts, setSlippagePts] = useState(() => seed?.slippage_points ?? "0");
  const [breakevenEnabled, setBreakevenEnabled] = useState(false);
  const [breakevenActivationUsd, setBreakevenActivationUsd] = useState("10");
  const [breakevenUnit, setBreakevenUnit] = useState<"usd" | "percent" | "percent_sl">("usd");
  const [breakevenBufferUsd, setBreakevenBufferUsd] = useState("1");
  const [trailingEnabled, setTrailingEnabled] = useState(false);
  const [trailingActivationUsd, setTrailingActivationUsd] = useState("20");
  const [trailingActivationUnit, setTrailingActivationUnit] = useState<"usd" | "percent" | "percent_sl">("percent");
  const [trailingOffsetUsd, setTrailingOffsetUsd] = useState("20");
  const [trailingOffsetUnit, setTrailingOffsetUnit] = useState<"usd" | "percent" | "percent_sl" | "step_sl">("step_sl");
  const [trailingIntervalPct, setTrailingIntervalPct] = useState("20");

  const usesPercent = stopLoss.unit === "percent" || takeProfit.unit === "percent";
  const entrySelection = {
    start_date: startDate || dates.data?.start_date || "",
    end_date: endDate || dates.data?.end_date || "",
    entry_time: entryTime,
    weekdays: selectedDays,
  };
  const canPreview = Boolean(
    operator && usesPercent && entrySelection.start_date && entrySelection.end_date &&
    entrySelection.start_date <= entrySelection.end_date && entryTime && selectedDays.length,
  );
  const entryReference = useQuery({
    queryKey: ["straddle-entry-reference", entrySelection],
    queryFn: ({ signal }) => straddleEntryReference(entrySelection, signal),
    enabled: canPreview,
    retry: false,
    staleTime: 30_000,
  });

  function thresholdAmount(threshold: PremiumThreshold, takeProfit: boolean) {
    return formatApproxThresholds({
      threshold,
      lotSize: Number(lotSize),
      entryPremiumPoints: Number(entryReference.data?.premium_points),
      isLoading: canPreview && entryReference.isPending,
      takeProfit,
      formatUsd: (amount) => fromUsd(amount),
    });
  }

  useEffect(() => {
    if (previousSeed.current === seed) return;
    previousSeed.current = seed ?? null;
    if (!seed) return;
    setStartDate(seed.start_date);
    setEndDate(seed.end_date);
    setEntryTime(seed.entry_time);
    setExitTime(seed.exit_time);
    setLotSize(String(seed.lot_size));
    setCapitalVal(
      currency === "INR"
        ? String(Number((Number(seed.initial_capital_usd) * INR_PER_USD).toFixed(4)))
        : seed.initial_capital_usd,
    );
    setStopLoss(seed.stop_loss);
    setTakeProfit(seed.take_profit);
    if (seed.weekdays?.length) setSelectedDays(seed.weekdays);
    if (seed.fee_bps != null) setFeeBps(seed.fee_bps);
    if (seed.slippage_points != null) setSlippagePts(seed.slippage_points);
    if (seed.fee_bps != null || seed.slippage_points != null) {
      const f = Number(seed.fee_bps ?? 0);
      const s = Number(seed.slippage_points ?? 0);
      setCostPreset(
        f === 0 && s === 0
          ? "0|0"
          : f === 1.5 && s === 0
            ? "1.5|0"
            : f === 3 && s === 0
              ? "3|0"
              : f === 1.5 && s === 2
                ? "1.5|2"
                : f === 3 && s === 5
                  ? "3|5"
                  : "custom",
      );
    }
  }, [seed, currency]);

  const run = useMutation({
    mutationFn: ({ data, forceRerun }: { data: FormData; forceRerun?: boolean }) => {
      const value = (name: string) => String(data.get(name) ?? "");
      const threshold = (name: string) => ({
        value: value(name),
        unit: value(`${name}_unit`) as PremiumUnit,
      });
      return submitStraddleSummary(
        {
          start_date: value("start_date"),
          end_date: value("end_date"),
          entry_time: value("entry_time"),
          exit_time: value("exit_time") || null,
          initial_capital_usd: value("initial_capital_usd"),
          weekdays: data.getAll("weekdays").map(Number),
          stop_loss: threshold("stop_loss"),
          take_profit: threshold("take_profit"),
          lot_size: Number(value("lot_size")),
          rebalance_on_imbalance: false,
          fee_bps: value("fee_bps") || "0",
          slippage_points: value("slippage_points") || "0",
          breakeven_enabled: breakevenEnabled,
          breakeven_activation_usd: breakevenActivationUsd || "10",
          breakeven_activation_unit: breakevenUnit,
          breakeven_buffer_usd: breakevenBufferUsd || "1",
          trailing_sl_enabled: trailingEnabled,
          trailing_activation_usd: trailingActivationUsd || "20",
          trailing_activation_unit: trailingActivationUnit,
          trailing_offset_usd: trailingOffsetUsd || "20",
          trailing_offset_unit: trailingOffsetUnit,
          trailing_interval_pct: trailingIntervalPct || "20",
        },
        Boolean(forceRerun),
      );
    },
    onSuccess: (resp) => {
      setSavedError("");
      const code = resp.backtest_id || resp.job_id;
      setActiveBacktestId(code);
      if (resp.cached && resp.result) {
        setCachedRun({ backtest_id: code, cached: true, result: resp.result });
        void queryClient.invalidateQueries({ queryKey: ["saved-backtests", "manual"] });
      } else {
        setCachedRun(null);
      }
    },
  });

  const jobId = cachedRun ? undefined : run.data?.job_id;
  const job = useQuery({
    queryKey: ["straddle-backtest", jobId],
    queryFn: () => straddleJob(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: ({ state }) => terminalStates.includes(state.data?.status ?? "") ? false : 2000,
  });

  const status = cachedRun ? "SUCCESS" : job.data?.status;
  const rawResult = cachedRun ? cachedRun.result : job.data?.result;
  const result = rawResult && "gross_pnl_inr" in rawResult ? rawResult : undefined;
  const displayBacktestId = result?.backtest_id || cachedRun?.backtest_id || activeBacktestId;
  const coverageSkipped = result?.coverage_skipped_dates;
  const running = Boolean(jobId) && !terminalStates.includes(status ?? "");
  const busy = run.isPending || running;
  const trades = result?.trades ?? [];
  const hasCosts = result?.net_pnl_inr != null;
  const wins = trades.filter((trade) => Number(trade.net_pnl_inr ?? trade.gross_pnl_inr) > 0).length;

  useEffect(() => {
    if (status && terminalStates.includes(status)) {
      void queryClient.invalidateQueries({ queryKey: ["straddle-dates"] });
      void queryClient.invalidateQueries({ queryKey: ["saved-backtests", "manual"] });
    }
  }, [jobId, status, queryClient]);

  useEffect(() => {
    onAiContextChange?.(() => ({
      settings: {
        start_date: startDate || dates.data?.start_date || "",
        end_date: endDate || dates.data?.end_date || "",
        entry_time: entryTime,
        exit_time: exitTime || "17:30 expiry",
        stop_loss: stopLoss,
        take_profit: takeProfit,
        capital: `${capitalVal} ${currency}`,
        lot_size: Number(lotSize),
        weekdays: selectedDays.map((d) => weekdays[d]),
        fee_bps: feeBps,
        slippage_points: slippagePts,
      },
      has_result: Boolean(result),
      summary: result
        ? {
            backtest_id: displayBacktestId,
            requested_sessions: result.requested_sessions,
            traded_sessions: result.traded_sessions,
            initial_capital_usd: result.initial_capital_usd,
            ending_equity_usd: result.ending_equity_usd,
            capital_return_pct: result.capital_return_pct,
            gross_pnl_inr: result.gross_pnl_inr,
            net_pnl_inr: result.net_pnl_inr,
            max_drawdown_inr: result.max_drawdown_inr,
            net_drawdown_inr: result.net_drawdown_inr,
            win_rate_pct: trades.length ? Number(((100 * wins) / trades.length).toFixed(2)) : null,
            data_sources: result.data_sources,
            entry_price_totals: result.entry_price_totals,
            sample_trades: trades.slice(-8).map((t) => ({
              date: t.date,
              strike: t.strike,
              reason: t.exit_reason,
              gross_pnl_inr: t.gross_pnl_inr,
              net_pnl_inr: t.net_pnl_inr,
            })),
          }
        : null,
      saved_runs_count: savedList.data?.length ?? 0,
    }));
  });

  function changeCurrency(next: Currency) {
    if (next === currency) return;
    setCapitalVal(String(Number(convertBacktestAmount(Number(capitalVal), currency, next).toFixed(4))));
    setCurrency(next);
  }

  function applyCostPreset(val: string) {
    setCostPreset(val);
    if (val !== "custom") {
      const [f, s] = val.split("|");
      setFeeBps(f);
      setSlippagePts(s);
    }
  }

  function buildFormData() {
    if (!form.current) return null;
    const data = new FormData(form.current);
    if (currency === "INR") {
      data.set("initial_capital_usd", String(Number(convertBacktestAmount(Number(capitalVal), "INR", "USD").toFixed(4))));
    }
    return data;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = buildFormData();
    if (data) run.mutate({ data, forceRerun: false });
  }

  async function loadSavedManualRun(backtestId: string) {
    try {
      setSavedError("");
      const saved = await getSavedBacktest<StraddleSummary>(backtestId);
      setCachedRun({ backtest_id: saved.backtest_id, cached: true, result: saved.result });
      setActiveBacktestId(saved.backtest_id);
      const p = saved.params;
      if (typeof p.start_date === "string") setStartDate(p.start_date);
      if (typeof p.end_date === "string") setEndDate(p.end_date);
      if (typeof p.entry_time === "string") setEntryTime(p.entry_time);
      if (typeof p.exit_time === "string" || p.exit_time === null) setExitTime(p.exit_time ? String(p.exit_time) : "");
      if (p.lot_size != null) setLotSize(String(p.lot_size));
      const lots = Number(p.lot_size ?? 100);
      const stop = readThreshold(p.stop_loss, lots) ?? readThreshold({ unit: "points", value: p.stop_loss_points }, lots);
      const target = readThreshold(p.take_profit, lots) ?? readThreshold({ unit: "points", value: p.take_profit_points }, lots);
      if (stop) setStopLoss(stop);
      if (target) setTakeProfit(target);
      if (Array.isArray(p.weekdays)) setSelectedDays(p.weekdays.map(Number));
      if (p.fee_bps != null || p.slippage_points != null) {
        const fStr = String(p.fee_bps ?? "0");
        const sStr = String(p.slippage_points ?? "0");
        setFeeBps(fStr);
        setSlippagePts(sStr);
        const fNum = Number(fStr);
        const sNum = Number(sStr);
        setCostPreset(
          fNum === 0 && sNum === 0
            ? "0|0"
            : fNum === 1.5 && sNum === 0
              ? "1.5|0"
              : fNum === 3 && sNum === 0
                ? "3|0"
                : fNum === 1.5 && sNum === 2
                  ? "1.5|2"
                  : fNum === 3 && sNum === 5
                    ? "3|5"
                    : "custom",
        );
      }
      if (p.breakeven_enabled != null) setBreakevenEnabled(Boolean(p.breakeven_enabled));
      if (p.breakeven_activation_usd != null) setBreakevenActivationUsd(String(p.breakeven_activation_usd));
      if (typeof p.breakeven_activation_unit === "string") {
        setBreakevenUnit(p.breakeven_activation_unit as "usd" | "percent" | "percent_sl");
      }
      if (p.breakeven_buffer_usd != null) setBreakevenBufferUsd(String(p.breakeven_buffer_usd));
      if (p.trailing_sl_enabled != null) setTrailingEnabled(Boolean(p.trailing_sl_enabled));
      if (p.trailing_activation_usd != null) setTrailingActivationUsd(String(p.trailing_activation_usd));
      if (typeof p.trailing_activation_unit === "string") {
        setTrailingActivationUnit(p.trailing_activation_unit as "usd" | "percent" | "percent_sl");
      }
      if (p.trailing_offset_usd != null) setTrailingOffsetUsd(String(p.trailing_offset_usd));
      if (typeof p.trailing_offset_unit === "string") {
        setTrailingOffsetUnit(p.trailing_offset_unit as "usd" | "percent" | "percent_sl" | "step_sl");
      }
      if (p.trailing_interval_pct != null) setTrailingIntervalPct(String(p.trailing_interval_pct));
    } catch (err) {
      setSavedError(requestError(err, `Could not load saved backtest ${backtestId}.`));
    }
  }

  function handleAutomate() {
    if (!onAutomate || !form.current?.reportValidity()) return;
    const data = new FormData(form.current);
    onAutomate({
      start_date: String(data.get("start_date") || dates.data?.start_date || "2024-01-01"),
      end_date: String(data.get("end_date") || dates.data?.end_date || "2026-11-28"),
      entry_time: entryTime || "21:30",
      exit_time: exitTime,
      stop_loss: stopLoss,
      take_profit: takeProfit,
      lot_size: Number(lotSize) || 100,
      initial_capital_usd: currency === "INR" ? String(Number((Number(capitalVal) / INR_PER_USD).toFixed(4))) : capitalVal,
      fee_bps: feeBps || "0",
      slippage_points: slippagePts || "0",
      weekdays: selectedDays.length ? selectedDays : [0, 1, 2, 3, 4, 5, 6],
    });
  }

  function exportSummary() {
    if (!result) return;
    const { trades, entry_price_totals, ...fields } = result;
    const scheduled = trades ? scheduledExitTotals(trades) : null;
    const summaryFields = scheduled ? {
      ...fields,
      scheduled_profit_count: scheduled.profit.count,
      scheduled_loss_count: scheduled.loss.count,
      scheduled_breakeven_count: scheduled.breakeven,
      scheduled_profit_inr: (scheduled.profit.cents / 100).toFixed(2),
      scheduled_loss_inr: (scheduled.loss.cents / 100).toFixed(2),
    } : fields;
    const currencyFields = Object.fromEntries(
      Object.entries(summaryFields)
        .filter(([key]) => key.endsWith("_inr"))
        .map(([key, value]) => [key.replace(/_inr$/, "_usd"), (Number(value) / INR_PER_USD).toFixed(2)]),
    );
    downloadCsv([{
      ...(Object.fromEntries(run.variables?.data.entries() ?? [])),
      ...summaryFields,
      ...entry_price_totals,
      ...currencyFields,
    }], "straddle-summary.csv");
  }

  const exitBadge = !exitTime
    ? "17:30 exp"
    : exitTime <= entryTime
      ? "Next day"
      : entryTime >= "17:30"
        ? "Next day"
        : "Same day";

  return (
    <div className="stack">
      <form ref={form} className="panel" onSubmit={onSubmit} aria-label="Straddle replay settings">
        <SectionHeading
          title={
            <>
              Replay settings{" "}
              <InfoTip text="Replays microsecond Delta trade ticks bridged seamlessly with 1-minute option and index bars." />
            </>
          }
          action={
            <div className="header-controls">
              <div className="inline-label">
                <span>Costs</span>
                <CustomSelect
                  compact
                  align="right"
                  ariaLabel="Fee and slippage preset"
                  value={costPreset}
                  options={COST_PRESETS}
                  onChange={applyCostPreset}
                />
              </div>
              <div className="inline-label replay-currency">
                <span>Currency</span>
                <CustomSelect
                  compact
                  align="right"
                  ariaLabel="Display currency"
                  value={currency}
                  options={[
                    { value: "USD", label: "USD ($)" },
                    { value: "INR", label: "INR (₹)" },
                  ]}
                  onChange={(v) => changeCurrency(v as Currency)}
                />
              </div>
            </div>
          }
        />

        <div className="replay-filters">
          <fieldset className="replay-period">
            <legend>Period (IST)</legend>
            <ReplayCalendar
              initialStart={dates.data?.start_date ?? ""}
              initialEnd={dates.data?.end_date ?? ""}
              minDate={completeness?.start_date ?? dates.data?.start_date ?? undefined}
              maxDate={completeness?.end_date ?? dates.data?.end_date ?? undefined}
              dateStatus={completeness?.date_status}
              valueStart={startDate || undefined}
              valueEnd={endDate || undefined}
              onRangeChange={(s, e) => { setStartDate(s); setEndDate(e); }}
            />
            {dates.isPending && <p className="hint" role="status">Checking combined archive dates…</p>}
            {dates.isError && <p className="hint">Authenticate or verify API to load saved dates.</p>}
          </fieldset>

          <fieldset className="replay-hours">
            <legend>Hours (IST)</legend>
            <div className="fields">
              <label>
                Entry
                <CustomTimePicker name="entry_time" ariaLabel="Entry time IST" value={entryTime} onChange={setEntryTime} required />
              </label>
              <label>
                Exit
                <CustomTimePicker name="exit_time" ariaLabel="Exit time IST" value={exitTime} onChange={setExitTime} allowClear placeholder="17:30 expiry" contextBadge={exitBadge} />
              </label>
            </div>
          </fieldset>

          <fieldset className="replay-thresholds">
            <legend>Risk limits</legend>
            <div className="premium-fields">
              <PremiumField label="Stop loss" name="stop_loss" threshold={stopLoss} onChange={setStopLoss}
                detail={thresholdAmount(stopLoss, false)} />
              <PremiumField label="Take profit" name="take_profit" threshold={takeProfit} onChange={setTakeProfit} takeProfit
                detail={thresholdAmount(takeProfit, true)} />
            </div>
          </fieldset>

          <fieldset className="replay-size">
            <legend>Position size</legend>
            <div className="replay-pair">
              <label>
                Capital ({currency})
                <input name="initial_capital_usd" type="number" value={capitalVal} onChange={(e) => setCapitalVal(e.target.value)} min={currency === "INR" ? "0.85" : "0.01"} step="0.0001" required />
              </label>
              <label>
                Lots per leg
                <input name="lot_size" type="number" value={lotSize} onChange={(e) => setLotSize(e.target.value)} min="1" step="1" required />
              </label>
            </div>
          </fieldset>
        </div>

        <input type="hidden" name="fee_bps" value={feeBps} />
        <input type="hidden" name="slippage_points" value={slippagePts} />
        {costPreset === "custom" && (
          <div className="inline-form">
            <label>
              Trading fee (bps per leg notional)
              <input type="number" min="0" max="100" step="0.1" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
            </label>
            <label>
              Slippage (BTCUSD pts per straddle)
              <input type="number" min="0" max="10000" step="0.5" value={slippagePts} onChange={(e) => setSlippagePts(e.target.value)} />
            </label>
          </div>
        )}

        <div className="fields" style={{ marginTop: "var(--s2)" }}>
          <div className="fields fields-2">
            <div style={{ display: "grid", gap: "var(--s2)" }}>
              <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={breakevenEnabled}
                  onChange={(e) => setBreakevenEnabled(e.target.checked)}
                  style={{ width: "16px", height: "16px", margin: 0 }}
                />
                <span><strong>Enable Breakeven SL</strong> (Fees + Profit Buffer)</span>
              </label>
              {breakevenEnabled && (
                <div className="replay-pair">
                  <label>
                    Breakeven Activation ({breakevenUnit === "percent" ? "% of TP" : breakevenUnit === "percent_sl" ? "% of SL" : "USD"})
                    <div className="input-unit-row">
                      <input type="number" min="0.5" step="0.5" value={breakevenActivationUsd} onChange={(e) => setBreakevenActivationUsd(e.target.value)} />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Breakeven activation unit"
                        value={breakevenUnit}
                        onChange={(v) => setBreakevenUnit(v as "usd" | "percent" | "percent_sl")}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of TP" },
                          { value: "percent_sl", label: "% of SL" },
                        ]}
                      />
                    </div>
                  </label>
                  <label>
                    Profit Buffer (+Fees) (USD)
                    <input type="number" min="0" step="0.5" value={breakevenBufferUsd} onChange={(e) => setBreakevenBufferUsd(e.target.value)} />
                  </label>
                </div>
              )}
            </div>

            <div style={{ display: "grid", gap: "var(--s2)" }}>
              <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={trailingEnabled}
                  onChange={(e) => setTrailingEnabled(e.target.checked)}
                  style={{ width: "16px", height: "16px", margin: 0 }}
                />
                <span><strong>Enable Trailing Stop Loss</strong></span>
              </label>
              {trailingEnabled && (
                <>
                  <div className="replay-pair">
                    <label>
                      Trailing Activation ({trailingActivationUnit === "percent" ? "% of TP" : trailingActivationUnit === "percent_sl" ? "% of SL" : "USD"})
                      <div className="input-unit-row">
                        <input type="number" min="0.5" step="0.5" value={trailingActivationUsd} onChange={(e) => setTrailingActivationUsd(e.target.value)} />
                        <CustomSelect
                          compact
                          align="right"
                          ariaLabel="Trailing activation unit"
                          value={trailingActivationUnit}
                          onChange={(v) => setTrailingActivationUnit(v as "usd" | "percent" | "percent_sl")}
                          options={[
                            { value: "usd", label: "USD ($)" },
                            { value: "percent", label: "% of TP" },
                            { value: "percent_sl", label: "% of SL" },
                          ]}
                        />
                      </div>
                    </label>
                    <label>
                      {trailingOffsetUnit === "step_sl"
                        ? "Reduce SL per Step (% of SL)"
                        : `Trailing Offset from Peak (${trailingOffsetUnit === "percent" ? "% of Peak" : trailingOffsetUnit === "percent_sl" ? "% of SL" : "USD"})`}
                      <div className="input-unit-row">
                        <input type="number" min="0.5" step="0.5" value={trailingOffsetUsd} onChange={(e) => setTrailingOffsetUsd(e.target.value)} />
                        <CustomSelect
                          compact
                          align="right"
                          ariaLabel="Trailing offset unit"
                          value={trailingOffsetUnit}
                          onChange={(v) => setTrailingOffsetUnit(v as "usd" | "percent" | "percent_sl" | "step_sl")}
                          options={[
                            { value: "step_sl", label: "Reduce SL % (Step)" },
                            { value: "usd", label: "USD ($)" },
                            { value: "percent", label: "% of Peak" },
                            { value: "percent_sl", label: "% of SL" },
                          ]}
                        />
                      </div>
                    </label>
                  </div>
                  {trailingOffsetUnit === "step_sl" && (
                    <label>
                      Step Interval (% of TP)
                      <input
                        type="number"
                        min="1"
                        max="100"
                        step="1"
                        value={trailingIntervalPct}
                        onChange={(e) => setTrailingIntervalPct(e.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="replay-actions">
          <fieldset>
            <legend>Entry days (IST)</legend>
            <div className="chips">
              {weekdays.map((day, index) => (
                <label key={day}>
                  <input
                    type="checkbox"
                    name="weekdays"
                    value={index}
                    checked={selectedDays.includes(index)}
                    onChange={(e) =>
                      setSelectedDays((cur) =>
                        e.target.checked ? [...cur, index].sort() : cur.filter((v) => v !== index),
                      )
                    }
                  />
                  {day}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="actions end-actions">
            {onAutomate && (
              <button type="button" className="secondary" onClick={handleAutomate}>
                <Icon name="layers" width="15" height="15" /> Automate Across Time Ranges →
              </button>
            )}
            <button type="submit" disabled={busy}>
              {run.isPending ? "Queueing…" : running ? "Running…" : "Run Backtest"}
            </button>
          </div>
        </div>
      </form>

      <div className="results">
        {savedError && <Notice kind="error">{savedError}</Notice>}
        {run.isError && <Notice kind="error">{requestError(run.error, "Could not queue the backtest. Try again.")}</Notice>}
        {job.isError && <Notice kind="info">Could not check status. Retrying…</Notice>}
        {running && !job.isError && (
          <Notice kind="info">
            {job.data?.progress ?? (status === "STARTED" ? "Backtest running…" : "Backtest queued.")}{" "}
            {activeBacktestId && <span className="pill mono">{activeBacktestId}</span>}
          </Notice>
        )}
        {(status === "FAILURE" || status === "REVOKED") && (
          <Notice kind="error">{job.data?.error ?? "The backtest did not complete. Try again."}</Notice>
        )}
        {!result && !running && !run.isPending && !run.isError && (
          <section className="panel">
            <DataState
              title="Run a manual backtest first"
              detail="Inspect P&L, capital growth, monthly stats, and trade fills — every completed run is saved in Supabase with a unique ID for quick recall below."
            />
          </section>
        )}

        <BacktestDisplayCurrency.Provider value={currency}>
          {result && (
            <section className="panel" aria-labelledby="straddle-result-heading">
              <SectionHeading
                id="straddle-result-heading"
                title="Backtest Summary"
                description={
                  <span className="summary-meta">
                    {displayBacktestId && <span className="pill mono">{displayBacktestId}</span>}
                    {cachedRun?.cached && <span className="pill pill-gain">Loaded from Supabase DB</span>}
                    <span>{result.traded_sessions} of {result.requested_sessions} sessions traded</span>
                    {result.data_sources && (
                      <>
                        {" · "}
                        {result.data_sources.ticks > 0 && <span className="source-pill src-ticks">{result.data_sources.ticks} Delta Ticks</span>}{" "}
                        {result.data_sources.hybrid > 0 && <span className="source-pill src-hybrid">{result.data_sources.hybrid} Hybrid</span>}{" "}
                        {result.data_sources.candles_1m > 0 && <span className="source-pill src-candles_1m">{result.data_sources.candles_1m} 1m Candles</span>}{" "}
                        {(result.data_sources.deribit_ticks ?? 0) > 0 && (
                          <span className="source-pill src-deribit_ticks">{result.data_sources.deribit_ticks} Deribit Ticks</span>
                        )}
                      </>
                    )}
                  </span>
                }
                action={
                  <div className="actions">
                    <button
                      type="button"
                      className="secondary pill-btn"
                      disabled={busy}
                      onClick={() => {
                        const d = buildFormData();
                        if (d) run.mutate({ data: d, forceRerun: true });
                      }}
                    >
                      <Icon name="refresh" width="14" height="14" /> Force Rerun
                    </button>
                    <button type="button" className="secondary" onClick={exportSummary}>
                      <Icon name="download" width="16" height="16" /> Summary CSV
                    </button>
                  </div>
                }
              />

              {coverageSkipped && coverageSkipped.length > 0 && (
                <Notice kind="info">
                  Skipped {coverageSkipped.length} of {result.requested_sessions} sessions with no listed Delta contract coverage{" "}
                  <InfoTip
                    text={`Skipped ${coverageSkipped.length} of ${result.requested_sessions} sessions with no listed Delta contract coverage (${coverageSkipped.map(displayDate).join(", ")}).`}
                  />
                </Notice>
              )}

              <dl className="kpis replay-kpis">
                <div><dt>Initial capital</dt><dd>{result.initial_capital_usd == null ? "—" : fromUsd(Number(result.initial_capital_usd))}</dd></div>
                <div><dt>Final capital</dt><dd>{result.ending_equity_usd == null ? "—" : fromUsd(Number(result.ending_equity_usd))}</dd></div>
                <div>
                  <dt>Capital change</dt>
                  <dd className={profitClass(result.capital_return_pct)}>
                    {result.capital_return_pct == null ? "—" : signedPercent.format(Number(result.capital_return_pct) / 100)}
                  </dd>
                </div>
                <div>
                  <dt>{hasCosts ? "Net P&L" : "Gross P&L"}</dt>
                  <dd className={profitClass(result.net_pnl_inr ?? result.gross_pnl_inr)}>
                    {fromInr(Number(result.net_pnl_inr ?? result.gross_pnl_inr), true)}
                    {hasCosts && <small>Gross {fromInr(Number(result.gross_pnl_inr), true)}</small>}
                  </dd>
                </div>
                <div>
                  <dt>Max drawdown</dt>
                  <dd>{fromInr(Number(result.net_drawdown_inr ?? result.max_drawdown_inr))}</dd>
                </div>
                <div>
                  <dt>Trades taken</dt>
                  <dd>
                    {trades.length.toLocaleString()}
                    {trades.length > 0 && <small>{((100 * wins) / trades.length).toFixed(1)}% win rate</small>}
                  </dd>
                </div>
              </dl>

              <Suspense fallback={<DataState kind="loading" title="Loading performance analysis…" />}>
                <RunAnalytics result={result} inputs={run.variables?.data} />
              </Suspense>
              <p className="hint">
                {hasCosts
                  ? `Net metrics include ${result.fee_bps} bps leg fees (capped at 10% of premium) and ${result.slippage_points} pts/straddle slippage.`
                  : "Zero-cost gross simulation. Select a Delta fee preset above to model execution costs."}
                {" "}1 BTC lot = 0.001 BTC.
              </p>
            </section>
          )}

          {result && trades.length > 0 && (
            <DailyTrades
              key={displayBacktestId || jobId}
              trades={trades}
              entryTotals={result.entry_price_totals}
              totalPnl={result.net_pnl_inr ?? result.gross_pnl_inr}
              totalPercent={result.return_pct}
              totalCommissionInr={result.total_commission_inr}
              hasCosts={hasCosts}
              timelineContext={{
                backtest_id: displayBacktestId || undefined,
                entry_time: entryTime || "21:30",
                exit_time: exitTime || null,
                initial_capital_usd: currency === "INR" ? String(Number((Number(capitalVal) / INR_PER_USD).toFixed(4))) : capitalVal,
                stop_loss: stopLoss,
                take_profit: takeProfit,
                lot_size: Number(lotSize) || 100,
                rebalance_on_imbalance: false,
                fee_bps: feeBps || "0",
                slippage_points: slippagePts || "0",
                breakeven_enabled: breakevenEnabled,
                breakeven_activation_usd: breakevenActivationUsd || "10",
                breakeven_activation_unit: breakevenUnit,
                breakeven_buffer_usd: breakevenBufferUsd || "1",
                trailing_sl_enabled: trailingEnabled,
                trailing_activation_usd: trailingActivationUsd || "20",
                trailing_activation_unit: trailingActivationUnit,
                trailing_offset_usd: trailingOffsetUsd || "20",
                trailing_offset_unit: trailingOffsetUnit,
                trailing_interval_pct: trailingIntervalPct || "20",
              }}
            />
          )}

          {savedList.data && savedList.data.length > 0 && (
            <section className="panel">
              <SectionHeading
                title={`Saved Strategy Backtests (${savedList.data.length})`}
                description="Persisted in Supabase DB with unique backtest IDs. Click any row to load results instantaneously without re-running."
              />
              <div className="scroll compact">
                <table className="mobile-cards">
                  <thead>
                    <tr>
                      <th>Backtest ID</th>
                      <th>Summary</th>
                      <th className="num">Sessions</th>
                      <th className="num">Net P&amp;L</th>
                      <th className="num">Return %</th>
                      <th className="num">Max DD %</th>
                      <th>Saved (IST)</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {savedList.data.map((item) => (
                      <tr
                        key={item.backtest_id}
                        className={displayBacktestId === item.backtest_id ? "clickable-row is-selected-row" : "clickable-row"}
                        onClick={() => void loadSavedManualRun(item.backtest_id)}
                      >
                        <td data-label="Backtest ID" title={backtestConfigTooltip(item)}>
                          <strong className="mono">{compactBacktestId(item.backtest_id)}</strong>
                        </td>
                        <td data-label="Summary" className="mobile-span-2">{item.title || "—"}</td>
                        <td data-label="Sessions" className="num">{item.trades_count.toLocaleString()}</td>
                        <td data-label="Net P&L" className={`num ${item.net_pnl_usd == null ? "" : item.net_pnl_usd > 0 ? "gain" : item.net_pnl_usd < 0 ? "loss" : ""}`}>
                          {item.net_pnl_usd != null ? fromUsd(item.net_pnl_usd) : "—"}
                        </td>
                        <td data-label="Return %" className={`num ${item.return_pct > 0 ? "gain" : item.return_pct < 0 ? "loss" : ""}`}>{item.return_pct.toFixed(2)}%</td>
                        <td data-label="Max DD %" className="num">{item.drawdown_pct.toFixed(2)}%</td>
                        <td data-label="Saved (IST)">{displayDateTime(item.created_at)}</td>
                        <td className="num actions-cell">
                          <div className="actions" style={{ justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="secondary row-action"
                              onClick={(e) => {
                                e.stopPropagation();
                                void loadSavedManualRun(item.backtest_id);
                              }}
                            >
                              Load Run
                            </button>
                            <button
                              type="button"
                              className="secondary row-action loss"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!window.confirm(`Delete saved backtest ${compactBacktestId(item.backtest_id)}?`)) return;
                                await deleteSavedBacktest(item.backtest_id);
                                if (displayBacktestId === item.backtest_id) {
                                  setActiveBacktestId("");
                                }
                                void savedList.refetch();
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </BacktestDisplayCurrency.Provider>
      </div>
    </div>
  );
}
