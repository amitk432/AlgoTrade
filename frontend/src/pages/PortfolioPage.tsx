import { FilterDialog } from "../components/ui/FilterDialog";
import { ModalBackdrop } from "../components/ui/ModalBackdrop";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { isAxiosError } from "axios";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  closeAllLivePositions,
  setPositionsBreakeven,
  closeLivePosition,
  getActiveTrades,
  getPortfolioDayDetail,
  getPortfolioIntraday,
  getPortfolioOverview,
  getTradeHistory,
  placeLiveOrder,
  placeLiveStraddle,
  previewLotBalance,
  sendActiveTradeEmail,
  type DailyLedgerRow,
  type LivePosition,
  type OpenOrder,
} from "../api/portfolioApi";
import { listAlgos, type AlgoTradeCycle } from "../api/algoApi";
import type { UserProfile } from "../api/authApi";
import { INR_PER_USD } from "../utils/finance";
import { premiumPointsToUsd, profileThresholds } from "../components/forms/premiumThresholds";
import { ReplayCalendar } from "../components/ui/Calendar";
import { displayDate, displayDateTime } from "../utils/date";
import { CustomSelect } from "../components/ui/CustomSelect";
import { useConfirmDialog } from "../components/ui/ConfirmDialog";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import type { AiModule } from "../api/aiApi";
import { DataError, DataState, Notice, requestError, useDialogA11y } from "../components/ui/Workspace";
import type { PortfolioTab } from "../navigation";
import { downloadCsv } from "../utils/csv";
import { groupTrades, parseOptionSymbol, type TradeGroup, type TradeRow } from "../utils/tradeGroups";
import {
  Avatar, Bento, Delta, Empty, Gauge, HeroCard, KpiCard, MiniBars, PageHero, Panel, Pill, Row, Rows,
  SegBar, Segmented, toneOf, todayLine, type StripItem,
} from "../design/Glass";
import { cycleExitLabel, cycleReason, exitLabel, orderReason } from "../design/statusReasons";
import "../design/pages/portfolio.css";

type HistoryRow = TradeRow & {
  stop_order_type?: string | null;
  stop_price?: number | null;
  filled?: boolean;
  average_fill_price?: number | null;
  cancellation_reason?: string | null;
};

/** What Delta itself reports about a closing order. */
function exchangeExit(order?: Pick<HistoryRow, "stop_order_type" | "filled" | "gross" | "source">): { label: string; detail: string } | null {
  if (!order?.filled) return null;
  if (order.stop_order_type === "take_profit_order") return { label: "TP hit", detail: "The take-profit order on Delta was triggered." };
  if (order.stop_order_type === "stop_loss_order") return { label: "SL hit", detail: "The stop-loss order on Delta was triggered." };
  if (!order.gross) return null; // opened a position, so there is no exit to explain
  if (/^(mobile|desktop|web)/.test(order.source)) return { label: "Manual close", detail: "Closed by hand in Delta's app or website." };
  if (order.source === "api") return { label: "Closed by API", detail: "Sent through the API key. The app did not save a reason for this older trade." };
  return null;
}

function positionTriggers(position: LivePosition, orders: OpenOrder[]) {
  const exitSide = position.side === "short" ? "buy" : "sell";
  const exits = orders.filter((order) => order.symbol === position.symbol && order.side === exitSide);
  const prices = (type: string) => [...new Set(exits.filter((order) => order.stop_order_type === type)
    .flatMap((order) => order.stop_price == null ? [] : [order.stop_price]))];
  return { sl: prices("stop_loss_order"), tp: prices("take_profit_order") };
}

type DisplayCurrency = "INR" | "USD";

const intradayClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit",
});
const sampleTime = (point: { sampled_at: string }) => Date.parse(point.sampled_at);

function formatMoney(usdAmount: number | null | undefined, currency: DisplayCurrency, signed = false) {
  if (usdAmount == null || Number.isNaN(usdAmount)) return "—";
  const val = currency === "INR" ? usdAmount * INR_PER_USD : usdAmount;
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(val);
}

function toneClass(value: number | null | undefined) {
  if (value == null || value === 0) return "";
  return value > 0 ? "gain" : "loss";
}

function expiryCountdown(mins: number | null) {
  if (mins == null) return "—";
  if (mins <= 0) return "Settling / Expired";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${m}m`;
}

type PositionGroup =
  | {
      type: "straddle";
      key: string;
      label: string;
      underlying: string;
      strike: string;
      expiry: string;
      side: "long" | "short";
      legs: [LivePosition, LivePosition];
      sizeSort: number;
      sizeLabel: string;
      entryPrice: number;
      markPrice: number;
      unrealizedPnl: number;
      marginUsd: number;
      entryTimeIst: string | null;
      entrySpotUsd: number | null;
      expiryRemaining: string | null;
      minutesToExpiry: number | null;
      greeks: { delta: number; theta: number; vega: number } | null;
    }
  | {
      type: "single";
      key: string;
      pos: LivePosition;
    };

function groupPositions(positions: LivePosition[]): PositionGroup[] {
  const buckets = new Map<string, { call?: LivePosition; put?: LivePosition; rest: LivePosition[] }>();
  const singles: LivePosition[] = [];

  for (const pos of positions) {
    const parsed = parseOptionSymbol(pos.symbol);
    if (!parsed) {
      singles.push(pos);
      continue;
    }
    const bucketKey = `${parsed.underlying}-${parsed.strike}-${parsed.expiry}-${pos.side}`;
    const bucket = buckets.get(bucketKey) ?? { rest: [] };
    if (parsed.kind === "C" && !bucket.call) bucket.call = pos;
    else if (parsed.kind === "P" && !bucket.put) bucket.put = pos;
    else bucket.rest.push(pos);
    buckets.set(bucketKey, bucket);
  }

  const groups: PositionGroup[] = [];
  for (const [key, bucket] of buckets) {
    if (bucket.call && bucket.put) {
      const c = bucket.call;
      const p = bucket.put;
      const parsed = parseOptionSymbol(c.symbol)!;
      const hasGreeks = Boolean(c.greeks && p.greeks);
      groups.push({
        type: "straddle",
        key: `straddle:${key}`,
        label: `${parsed.underlying}-${parsed.strike}-${parsed.expiry}`,
        underlying: parsed.underlying,
        strike: parsed.strike,
        expiry: parsed.expiry,
        side: c.side,
        legs: [c, p],
        sizeSort: c.abs_size + p.abs_size,
        sizeLabel: c.abs_size === p.abs_size ? `${c.abs_size} ea` : `${c.abs_size} / ${p.abs_size}`,
        entryPrice: c.entry_price + p.entry_price,
        markPrice: c.mark_price + p.mark_price,
        unrealizedPnl: c.unrealized_pnl_usd + p.unrealized_pnl_usd,
        marginUsd: c.margin_usd + p.margin_usd,
        entryTimeIst: c.entry_time_ist ?? p.entry_time_ist ?? null,
        entrySpotUsd: c.entry_spot_usd ?? p.entry_spot_usd ?? null,
        expiryRemaining: c.expiry_remaining ?? p.expiry_remaining ?? null,
        minutesToExpiry: c.minutes_to_expiry ?? p.minutes_to_expiry ?? null,
        greeks: hasGreeks
          ? {
              delta: c.greeks!.delta + p.greeks!.delta,
              theta: c.greeks!.theta + p.greeks!.theta,
              vega: c.greeks!.vega + p.greeks!.vega,
            }
          : null,
      });
    } else {
      if (bucket.call) singles.push(bucket.call);
      if (bucket.put) singles.push(bucket.put);
    }
    singles.push(...bucket.rest);
  }

  for (const pos of singles) {
    groups.push({ type: "single", key: `single:${pos.symbol}`, pos });
  }
  return groups;
}

/** Headline figure with dimmed decimals; works for USD and INR strings and the masked placeholder. */
function Amount({ text }: { text: string }) {
  const dot = text.lastIndexOf(".");
  return dot < 0 ? <>{text}</> : <>{text.slice(0, dot)}<span className="g-cents">{text.slice(dot)}</span></>;
}

/** Recharts tooltip in the dark floating glass style. */
const tipProps = {
  contentStyle: { background: "var(--tip-bg)", border: 0, borderRadius: 16, boxShadow: "0 18px 40px -14px rgb(0 0 0 / .6)", padding: "8px 12px" },
  labelStyle: { color: "var(--tip-text)", opacity: 0.75, fontSize: 12 },
  itemStyle: { color: "var(--tip-text)", fontWeight: 650 },
};

function zeroSplitOffset(values: number[]): number {
  if (!values.length) return 0.5;
  const max = Math.max(...values);
  const min = Math.min(...values);
  if (max <= 0) return 0;
  if (min >= 0) return 1;
  return max / (max - min);
}

function MissingDeltaKeyCard({ onOpenKeys }: { onOpenKeys?: () => void }) {
  const action = onOpenKeys ? (
    <button type="button" className="button" onClick={onOpenKeys}>
      <Icon name="key" width="16" height="16" /> Configure API Keys
    </button>
  ) : (
    <Link to="/profile" className="button">
      <Icon name="key" width="16" height="16" /> Configure API Keys
    </Link>
  );
  return (
    <Panel>
      <Empty
        icon="key"
        title="Connect your Delta Exchange India API key"
        detail="Add your Delta Exchange India API key and secret in your account settings to stream live wallet balances, margin, daily ledger, 1-minute active trade tracking, and order controls."
        action={action}
      />
    </Panel>
  );
}

export default function PortfolioPage({
  tab,
  user,
  onOpenKeys,
}: {
  tab: PortfolioTab;
  user?: UserProfile | null;
  onOpenKeys?: () => void;
}) {
  const qc = useQueryClient();
  const [currency, setCurrency] = useState<DisplayCurrency>(() => user?.preferred_currency ?? "USD");
  const hasDelta = user ? user.delta_configured : true;

  // Sub-module states
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedDaySymbol, setSelectedDaySymbol] = useState("");
  const [intradayDate, setIntradayDate] = useState("");
  const [intradaySymbol, setIntradaySymbol] = useState("");
  const [params, setParams] = useSearchParams();
  const chosenView = params.get("view");
  const activeView = chosenView === "timeline" || chosenView === "ticket" ? chosenView : "positions";
  const overviewView = chosenView === "ledger" || chosenView === "wallets" ? chosenView : "performance";
  function selectView(value: string) {
    const next = new URLSearchParams(params);
    next.set("view", value);
    setParams(next);
  }
  function openIntradayGraph(symbol: string) {
    setIntradaySymbol(symbol);
    selectView("timeline");
  }
  const [histStart, setHistStart] = useState("");
  const [histEnd, setHistEnd] = useState("");
  const [histSymbol, setHistSymbol] = useState("");
  const [histSide, setHistSide] = useState("");
  const [histContractType, setHistContractType] = useState("");
  const [histTab, setHistTab] = useState<"orders" | "fills">("orders");

  const [actionNotice, setActionNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [hideBalances, toggleHideBalances] = useBalanceVisibility();
  const fmtAcct = (usdAmount: number | null | undefined, signed = false) =>
    hideBalances ? "••••••" : formatMoney(usdAmount, currency, signed);

  // Close modal
  const [closeModal, setCloseModal] = useState<LivePosition | null>(null);
  const [closeSize, setCloseSize] = useState("");
  const [closeType, setCloseType] = useState<"market_order" | "limit_order">("market_order");
  const [closeLimit, setCloseLimit] = useState("");

  // Quick Order ticket (Active Trades)
  const [ticketProductId, setTicketProductId] = useState("");
  const [ticketPairProductId, setTicketPairProductId] = useState("");
  const [ticketNormalize, setTicketNormalize] = useState<boolean>(() => user?.lot_balancing_enabled ?? false);
  useEffect(() => {
    if (user?.lot_balancing_enabled !== undefined) {
      setTicketNormalize(Boolean(user.lot_balancing_enabled));
    }
  }, [user?.lot_balancing_enabled]);
  const [ticketSide, setTicketSide] = useState<"buy" | "sell">("sell");
  const [ticketType, setTicketType] = useState<"limit_order" | "market_order">("limit_order");
  const [ticketSize, setTicketSize] = useState("200");
  const [ticketLeverage, setTicketLeverage] = useState("100");
  const [ticketLimit, setTicketLimit] = useState("");
  const [ticketPairLimit, setTicketPairLimit] = useState("");
  const [ticketReduce, setTicketReduce] = useState(false);

  const closePosDialogRef = useRef<HTMLElement>(null);
  const dayDialogRef = useRef<HTMLElement>(null);
  const confirm = useConfirmDialog();
  const closePosModalFn = useCallback(() => setCloseModal(null), []);
  const closeDayModalFn = useCallback(() => setSelectedDay(null), []);
  useDialogA11y(Boolean(closeModal), closePosModalFn, closePosDialogRef);
  useDialogA11y(Boolean(selectedDay), closeDayModalFn, dayDialogRef);

  const overview = useQuery({
    queryKey: ["portfolio-overview"],
    queryFn: getPortfolioOverview,
    enabled: hasDelta && tab === "overview",
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const active = useQuery({
    queryKey: ["portfolio-active"],
    queryFn: getActiveTrades,
    enabled: hasDelta && tab === "active",
    refetchInterval: 2_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const intraday = useQuery({
    queryKey: ["portfolio-intraday", intradayDate, intradaySymbol],
    queryFn: () => getPortfolioIntraday(intradayDate || undefined, intradaySymbol || undefined),
    enabled: hasDelta && tab === "active",
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const dayDetail = useQuery({
    queryKey: ["portfolio-day", selectedDay],
    queryFn: () => getPortfolioDayDetail(selectedDay!),
    enabled: hasDelta && Boolean(selectedDay),
    retry: false,
  });

  const daySymbolIntraday = useQuery({
    queryKey: ["portfolio-day-symbol", selectedDay, selectedDaySymbol],
    queryFn: () => getPortfolioIntraday(selectedDay!, selectedDaySymbol),
    enabled: hasDelta && Boolean(selectedDay) && Boolean(selectedDaySymbol),
    retry: false,
  });

  useEffect(() => {
    setSelectedDaySymbol("");
  }, [selectedDay]);

function formatExecutedIst(raw: string | null | undefined) {
  if (!raw) return "—";
  const parts = raw.split(", ");
  if (parts.length < 2) return raw;
  const timePart = parts[1].replace(/\s+IST$/i, "");
  return (
    <>
      <div>{parts[0]}</div>
      <div className="pf-exec-time">{timePart}</div>
    </>
  );
}

  const algoHistory = useQuery({
    queryKey: ["algo-strategies"],
    queryFn: listAlgos,
    enabled: hasDelta && (tab === "history" || tab === "active" || Boolean(selectedDay)),
    retry: false,
  });
  const defaultSlTpBySymbol = useMemo(() => {
    const map = new Map<string, NonNullable<typeof active.data>["default_sl_tp"] extends Array<infer T> | undefined ? T : never>();
    for (const grp of active.data?.default_sl_tp ?? []) {
      for (const sym of grp.symbols) map.set(sym, grp);
    }
    return map;
  }, [active.data?.default_sl_tp]);

  const openCycleBySymbol = useMemo(() => {
    const result = new Map<string, AlgoTradeCycle>();
    for (const cycle of algoHistory.data?.cycles ?? []) {
      if (cycle.mode !== "live" || cycle.status !== "open") continue;
      if (cycle.call_symbol) result.set(cycle.call_symbol, cycle);
      if (cycle.put_symbol) result.set(cycle.put_symbol, cycle);
    }
    return result;
  }, [algoHistory.data]);
  const cycleByExitOrder = useMemo(() => {
    const result = new Map<string, AlgoTradeCycle>();
    for (const cycle of algoHistory.data?.cycles ?? []) {
      if (cycle.mode !== "live" || cycle.status !== "closed") continue;
      for (const order of cycle.orders) {
        if (order.order_id != null && order.action.toLowerCase() === "exit") {
          result.set(String(order.order_id), cycle);
        }
      }
    }
    return result;
  }, [algoHistory.data]);

  const history = useQuery({
    queryKey: ["portfolio-history", histStart, histEnd, histSymbol, histSide, histContractType],
    queryFn: () =>
      getTradeHistory({
        start_date: histStart || undefined,
        end_date: histEnd || undefined,
        symbol: histSymbol || undefined,
        side: histSide || undefined,
        contract_type: histContractType || undefined,
      }),
    enabled: hasDelta && tab === "history",
    retry: false,
  });

  function invalidatePortfolio() {
    void qc.invalidateQueries({ queryKey: ["portfolio-overview"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-active"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-intraday"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-history"] });
    void qc.invalidateQueries({ queryKey: ["algo-strategies"] });
  }

  const [unconfirmedTicket, setUnconfirmedTicket] = useState(false);
  const ticketBlocked = unconfirmedTicket ? "Reconcile the previous submission before placing another order." : !user?.delta_configured ? "Connect Delta credentials to submit an order."
    : user.trading_mode === "read_only" ? "Read Only blocks order submission."
    : user.trading_mode !== "live" && !ticketReduce ? "Close Only permits reduce-only orders." : "";
  function orderError(error: unknown, fallback: string) {
    invalidatePortfolio();
    const status = isAxiosError(error) ? error.response?.status : undefined;
    return !status || status >= 500
      ? "Order outcome unconfirmed. Reconcile orders, fills and open positions on Delta before another submission."
      : requestError(error, fallback);
  }
  const placeMut = useMutation({
    mutationFn: placeLiveOrder,
    onSuccess: () => {
      setActionNotice({ kind: "success", text: "Order submitted to Delta Exchange India." });
      setTicketLimit("");
      invalidatePortfolio();
    },
    onError: (error) => {
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (!status || status >= 500) setUnconfirmedTicket(true);
      setActionNotice({ kind: "error", text: orderError(error, "Order submission failed.") });
    },
  });

  const straddleMut = useMutation({
    mutationFn: placeLiveStraddle,
    onSuccess: (res) => {
      const lb = res.lot_balance;
      setActionNotice({
        kind: "success",
        text: lb
          ? `Balanced straddle submitted (${lb.ce_lots} CE / ${lb.pe_lots} PE · $${lb.ce_premium_value_usd.toFixed(2)} vs $${lb.pe_premium_value_usd.toFixed(2)}).`
          : "Straddle orders submitted to Delta Exchange India.",
      });
      setTicketLimit("");
      setTicketPairLimit("");
      invalidatePortfolio();
    },
    onError: (error) => {
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (!status || status >= 500) setUnconfirmedTicket(true);
      setActionNotice({ kind: "error", text: orderError(error, "Straddle order submission failed.") });
    },
  });

  const ticketIsBalanced = ticketNormalize && !ticketReduce;
  const ticketCallPid = Number(ticketProductId) || 0;
  const ticketPutPid = Number(ticketPairProductId) || 0;
  const ticketTotalLots = Math.round(Number(ticketSize) || 0);
  const ticketPreviewQuery = useQuery({
    queryKey: ["lot-balance-preview", ticketCallPid, ticketPutPid, ticketTotalLots],
    queryFn: () =>
      previewLotBalance({
        mode: "total_split",
        total_lots: ticketTotalLots,
        call_product_id: ticketCallPid,
        put_product_id: ticketPutPid,
        price_source: "mark",
      }),
    enabled: tab === "active" && activeView === "ticket" && ticketIsBalanced && ticketCallPid > 0 && ticketPutPid > 0 && ticketTotalLots >= 2,
    retry: false,
    staleTime: 10_000,
  });

  const closeMut = useMutation({
    mutationFn: closeLivePosition,
    onSuccess: () => {
      setCloseModal(null);
      setActionNotice({ kind: "success", text: "Close order placed for position." });
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: orderError(e, "Could not close position.") }),
  });

  const closeAllMut = useMutation({
    mutationFn: closeAllLivePositions,
    onSuccess: result => {
      const complete = result.submitted === result.requested;
      setActionNotice({
        kind: complete ? "success" : "error",
        text: complete
          ? `Close orders submitted for ${result.submitted} position(s). Awaiting Delta fill confirmation.`
          : `Submitted ${result.submitted}/${result.requested} close orders. Review remaining positions: ${result.failed_symbols.join(", ")}.`,
      });
      invalidatePortfolio();
    },
    onError: error => setActionNotice({ kind: "error", text: orderError(error, "Could not close all positions.") }),
  });

  const breakevenMut = useMutation({
    mutationFn: setPositionsBreakeven,
    onSuccess: (res) => {
      setActionNotice({
        kind: "success",
        text: res.enabled
          ? `Fee-only breakeven ON · Floor locked at $${(res.fee_floor_usd ?? 0).toFixed(2)} (sum of fees for ${res.position_count} open position(s)).`
          : "Breakeven stop-loss turned OFF.",
      });
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: orderError(e, "Could not update breakeven stop-loss.") }),
  });

  const sendAiEmailMut = useMutation({
    mutationFn: sendActiveTradeEmail,
    onSuccess: (res) => {
      setActionNotice({
        kind: "success",
        text: `Active trade AI analysis email sent (${res.positions_count} open position${res.positions_count === 1 ? "" : "s"}).`,
      });
    },
    onError: (e) => setActionNotice({ kind: "error", text: requestError(e, "Could not send active trade AI email.") }),
  });

  const activeContractOptions = useMemo(
    () =>
      (active.data?.positions ?? []).map((pos) => ({
        value: String(pos.product_id),
        label: `${pos.symbol} (${pos.side.toUpperCase()} ${pos.abs_size} @ $${pos.mark_price.toFixed(2)})`,
      })),
    [active.data?.positions],
  );

  const isRefreshing =
    (tab === "overview" && overview.isFetching) ||
    (tab === "active" && (active.isFetching || intraday.isFetching)) ||
    (tab === "history" && history.isFetching);

  const hasSyncError =
    (tab === "overview" && overview.isError) ||
    (tab === "active" && (active.isError || intraday.isError)) ||
    (tab === "history" && history.isError);

  function refreshActiveTab() {
    if (tab === "overview") void overview.refetch({ cancelRefetch: true });
    if (tab === "active") {
      void active.refetch({ cancelRefetch: true });
      void intraday.refetch({ cancelRefetch: true });
    }
    if (tab === "history") void history.refetch({ cancelRefetch: true });
  }

  const spotDisplay =
    overview.data?.btc_spot_usd ?? active.data?.btc_spot_usd ?? null;
  const xautSpotDisplay =
    overview.data?.xaut_spot_usd ?? active.data?.xaut_spot_usd ?? null;
  const fallbackDayRow: DailyLedgerRow | undefined = selectedDay
    ? overview.data?.daily_ledger.find((r) => r.date === selectedDay)
    : undefined;
  const modalDay = dayDetail.data ?? fallbackDayRow;

  const ledgerRows = overview.data?.daily_ledger ?? [];
  const ledgerTable = useTableData(ledgerRows, {
    defaultSort: { key: "date", dir: "desc" },
    accessors: {
      date: (d) => d.date,
      opening: (d) => d.opening_balance_usd,
      deposits: (d) => d.deposits_usd,
      withdrawals: (d) => d.withdrawals_usd,
      gross: (d) => d.gross_pnl_usd,
      fees: (d) => d.fees_usd,
      net: (d) => d.net_pnl_usd,
      closing: (d) => d.closing_balance_usd,
      trades: (d) => d.trade_count,
    },
  });

  const positionRows = active.data?.positions ?? [];
  const positionGroups = useMemo(() => groupPositions(positionRows), [positionRows]);
  const straddleCount = useMemo(
    () => positionGroups.filter((g) => g.type === "straddle").length,
    [positionGroups],
  );
  const [expandedStraddles, setExpandedStraddles] = useState<Record<string, boolean>>({});
  const toggleStraddle = useCallback((key: string) => {
    setExpandedStraddles((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const positionsTable = useTableData(positionGroups, {
    defaultSort: { key: "pnl", dir: "desc" },
    accessors: {
      symbol: (g) => (g.type === "straddle" ? g.label : g.pos.symbol),
      side: (g) => (g.type === "straddle" ? g.side : g.pos.side),
      size: (g) => (g.type === "straddle" ? g.sizeSort : g.pos.abs_size),
      entry: (g) => (g.type === "straddle" ? g.entryPrice : g.pos.entry_price),
      mark: (g) => (g.type === "straddle" ? g.markPrice : g.pos.mark_price),
      pnl: (g) => (g.type === "straddle" ? g.unrealizedPnl : g.pos.unrealized_pnl_usd),
      margin: (g) => (g.type === "straddle" ? g.marginUsd : g.pos.margin_usd),
      executed: (g) => (g.type === "straddle" ? g.entryTimeIst ?? "" : g.pos.entry_time_ist ?? ""),
      entry_btc: (g) => (g.type === "straddle" ? g.entrySpotUsd : g.pos.entry_spot_usd ?? null),
      expiry: (g) => (g.type === "straddle" ? g.minutesToExpiry : g.pos.minutes_to_expiry ?? null),
    },
  });

  const fillRows = history.data?.fills ?? [];
  const fillsTable = useTableData(fillRows, {
    defaultSort: { key: "time", dir: "desc" },
    accessors: {
      time: (f) => f.created_at,
      symbol: (f) => f.symbol,
      side: (f) => f.side,
      size: (f) => f.size,
      price: (f) => f.price,
      role: (f) => f.role || f.fill_type || "",
      fee: (f) => f.fee_usd,
    },
  });

  const tradeAccessors = {
    time: (g: TradeRow) => g.time,
    symbol: (g: TradeRow) => g.symbol,
    side: (g: TradeRow) => g.side,
    source: (g: TradeRow) => g.source,
    state: (g: TradeRow) => g.state ?? "",
    size: (g: TradeRow) => g.size,
    price: (g: TradeRow) => g.price,
    cashflow: (g: TradeRow) => g.cashflow,
    gross: (g: TradeRow) => g.gross,
    fees: (g: TradeRow) => g.fees,
    net: (g: TradeRow) => g.net,
  };
  const orderGroups = useMemo(() => groupTrades((history.data?.orders ?? []).map((o): HistoryRow => ({
    ...o, time: o.created_at, source: o.source || o.order_type, price: o.average_fill_price ?? o.limit_price,
    cashflow: o.cashflow_usd ?? null, gross: o.gross_pnl_usd ?? null, fees: o.fees_usd ?? null, net: o.net_pnl_usd ?? null,
  }))), [history.data]);
  const ordersTable = useTableData(orderGroups, { defaultSort: { key: "time", dir: "desc" }, accessors: tradeAccessors });

  const dayTradeGroups = useMemo(() => groupTrades((modalDay?.trades ?? []).map((t): HistoryRow => ({
    ...t, time: t.time_ist, source: t.source || t.order_type, price: t.fill_price,
    cashflow: t.cashflow_usd, gross: t.gross_pnl_usd, fees: t.fees_usd, net: t.net_pnl_usd,
  }))), [modalDay]);
  const dayTradesTable = useTableData(dayTradeGroups, { defaultSort: { key: "time", dir: "desc" }, accessors: tradeAccessors });

  const activeSeriesRaw = intradaySymbol
    ? (intraday.data?.trade_series ?? [])
    : (intraday.data?.portfolio_series ?? []);
  const seriesMetricKey = intradaySymbol ? "unrealized_pnl_usd" : "equity_usd";
  const pointValue = (pt: (typeof activeSeriesRaw)[number] | undefined) => {
    if (!pt) return 0;
    if (!intradaySymbol && "equity_usd" in pt && pt.equity_usd != null) return pt.equity_usd;
    return pt.unrealized_pnl_usd;
  };
  const activeStats = intradaySymbol
    ? intraday.data?.trade_stats
    : (intraday.data?.portfolio_stats ?? intraday.data?.equity_stats);
  const activeIntradayOffset = zeroSplitOffset(activeSeriesRaw.map((p) => pointValue(p)));
  const activeTradeSpans = useMemo(() => {
    if (intradaySymbol) return [] as { start: number; end: number; startIdx: number; endIdx: number }[];
    const pts = intraday.data?.portfolio_series ?? [];
    const spans: { start: number; end: number; startIdx: number; endIdx: number }[] = [];
    let openStart: number | null = null;
    let openIdx = -1;
    for (let i = 0; i < pts.length; i++) {
      const activeNow = (pts[i].positions_count ?? 0) > 0;
      const t = new Date(pts[i].sampled_at).getTime();
      if (activeNow && openStart === null) {
        openStart = t;
        openIdx = i;
      } else if (!activeNow && openStart !== null) {
        const prevT = new Date(pts[i - 1].sampled_at).getTime();
        spans.push({ start: openStart, end: prevT, startIdx: openIdx, endIdx: i - 1 });
        openStart = null;
        openIdx = -1;
      }
    }
    if (openStart !== null && pts.length > 0) {
      spans.push({ start: openStart, end: new Date(pts[pts.length - 1].sampled_at).getTime(), startIdx: openIdx, endIdx: pts.length - 1 });
    }
    return spans;
  }, [intradaySymbol, intraday.data?.portfolio_series]);
  const spanBoundarySet = useMemo(() => {
    const entries = new Set<number>();
    const exits = new Set<number>();
    for (const s of activeTradeSpans) {
      entries.add(s.startIdx);
      exits.add(s.endIdx);
    }
    return { entries, exits };
  }, [activeTradeSpans]);
  const latestPortfolioSample = intraday.data?.portfolio_series?.at(-1);
  const daySummary = intraday.data?.day_summary;
  const openingBalanceUsd = daySummary?.opening_balance_usd ?? intraday.data?.portfolio_series?.[0]?.total_balance_usd ?? null;
  const dayFeesUsd = daySummary?.fees_usd ?? 0;
  const dayGrossRealizedUsd = daySummary?.gross_realized_usd ?? 0;
  const dayNetRealizedUsd = daySummary?.net_realized_usd ?? latestPortfolioSample?.realized_today_usd ?? 0;
  const totalLiveUnrealizedPnl = useMemo(() => {
    const positions = active.data?.positions ?? [];
    if (intradaySymbol) {
      const match = positions.find((p) => p.symbol === intradaySymbol);
      return match ? match.unrealized_pnl_usd : (activeSeriesRaw.at(-1)?.unrealized_pnl_usd ?? null);
    }
    const openSum = positions.reduce((sum, p) => sum + p.unrealized_pnl_usd, 0);
    return dayNetRealizedUsd + openSum;
  }, [active.data?.positions, activeSeriesRaw, intradaySymbol, dayNetRealizedUsd]);
  const portfolioUnrealizedPnl = useMemo(() => {
    const positions = active.data?.positions ?? [];
    if (!positions.length) return null;
    return positions.reduce((sum, p) => sum + p.unrealized_pnl_usd, 0);
  }, [active.data?.positions]);

  const orderById = useMemo(() => new Map(orderGroups.flatMap((g) => g.legs).map((o) => [String(o.id), o])), [orderGroups]);

  function exitOf(id: string | number | null, order?: Parameters<typeof exchangeExit>[0]) {
    const cycle = id == null ? undefined : cycleByExitOrder.get(String(id));
    const cycleLabel = cycle && cycleExitLabel(cycle);
    if (cycle && cycleLabel) return { label: cycleLabel, detail: cycleReason(cycle) };
    const recorded = id == null ? undefined : history.data?.exit_reasons?.[String(id)] ?? dayDetail.data?.exit_reasons?.[String(id)];
    return recorded ? { label: exitLabel(recorded), detail: recorded } : exchangeExit(order);
  }

  /** Exit reasons for one or more orders: the short label, with the full reason on hover. */
  function historyExit(orders: { id: string | number | null; order?: HistoryRow }[]) {
    const exits = orders.flatMap(({ id, order }) => exitOf(id, order) ?? []);
    const labels = [...new Set(exits.map((e) => e.label))];
    const stops = [...new Set(orders.flatMap(({ order }) => order?.stop_price ?? []))];
    return <>
      {labels.length ? (
        <Pill dot={false} reason={hideBalances ? undefined : [...new Set(exits.map((e) => e.detail))].join(" ")}>{labels.join(", ")}</Pill>
      ) : "—"}
      {stops.map((stop) => <div className="hint" key={stop}>Trigger {formatMoney(stop, currency)}</div>)}
    </>;
  }

  /** Rows for combined trades: a straddle or strangle is one row that opens into its legs. */
  function tradeRows(groups: TradeGroup<HistoryRow>[], { inDay = false } = {}) {
    const cells = (t: TradeRow, legs: HistoryRow[], size: string, name: ReactNode) => <>
      <td data-label="Time (IST)">{inDay ? t.time.slice(11, 19) : displayDateTime(t.time)}</td>
      <td data-label="Symbol" className="mobile-span-2">{name}</td>
      <td data-label="Side">{t.side ? <Pill tone={t.side === "sell" ? "loss" : "gain"}>{t.side === "sell" ? "Sell" : "Buy"}</Pill> : "—"}</td>
      <td data-label="Source">{t.source}</td>
      {!inDay && <td data-label="State"><Pill dot={false} reason={orderReason({ ...legs[0], state: t.state ?? "" })}>{t.state}</Pill></td>}
      <td data-label="Exit reason / trigger">{historyExit(legs.map((order) => ({ id: order.id, order })))}</td>
      <td data-label="Size" className="num">{size}</td>
      <td data-label="Fill / limit" className="num">{t.price != null ? formatMoney(t.price, currency) : "—"}</td>
      <td data-label="Cashflow" className={["num", toneClass(t.cashflow)].join(" ")}>{t.cashflow != null ? fmtAcct(t.cashflow, true) : "—"}</td>
      <td data-label="Gross P&L" className={["num", toneClass(t.gross)].join(" ")}>{t.gross != null ? fmtAcct(t.gross, true) : "—"}</td>
      <td data-label="Fees" className="num">{t.fees != null ? fmtAcct(t.fees) : "—"}</td>
      <td data-label="Net P&L" className={["num", toneClass(t.net)].join(" ")}><strong>{t.net != null ? fmtAcct(t.net, true) : "—"}</strong></td>
    </>;
    return groups.flatMap((g) => {
      if (!g.kind) return [<tr key={g.key}>{cells(g, g.legs, g.sizeLabel, <strong>{g.symbol}</strong>)}</tr>];
      const open = Boolean(expandedStraddles[g.key]);
      const toggle = () => toggleStraddle(g.key);
      return [
        <tr key={g.key} className="clickable-row" onClick={toggle}>
          {cells(g, g.legs, g.sizeLabel, (
            <span className="pf-sym">
              <button type="button" className="pf-expand-btn" aria-expanded={open}
                aria-label={`${open ? "Hide" : "Show"} legs of ${g.symbol}`}
                onClick={(e) => { e.stopPropagation(); toggle(); }}>
                <Icon name={open ? "chevronDown" : "chevronRight"} width="13" height="13" />
              </button>
              <span className="pf-straddle-title">
                <strong>{g.symbol}</strong>
                <span className="pf-straddle-badge">{g.kind} · 2 legs</span>
              </span>
            </span>
          ))}
        </tr>,
        ...(open ? g.legs.map((leg) => (
          <tr key={`${g.key}:${leg.id}`} className="pf-leg-row">
            {cells(leg, [leg], String(leg.size ?? "—"), (
              <span className="pf-sym pf-sym-leg"><span className="pf-leg-connector" aria-hidden="true">└</span><strong>{leg.symbol}</strong></span>
            ))}
          </tr>
        )) : []),
      ];
    });
  }

  const slTpSummary = useMemo(() => {
    const allPos = active.data?.positions ?? [];
    const scopedPos = intradaySymbol ? allPos.filter((p) => p.symbol === intradaySymbol) : allPos;
    if (!scopedPos.length) return null;

    const triggers = scopedPos.length === 1 ? positionTriggers(scopedPos[0], active.data?.open_orders ?? []) : null;

    const entryCombinedPts = scopedPos.reduce((sum, p) => sum + p.entry_price, 0);
    const markCombinedPts = scopedPos.reduce((sum, p) => sum + p.mark_price, 0);
    const isShort = scopedPos.every((p) => p.side === "short");
    const defaults = profileThresholds(user);

    const slVal = Number(defaults.stop_loss.value);
    const slPts = defaults.stop_loss.unit === "percent" ? (entryCombinedPts * slVal) / 100 : slVal;
    const slUsdRaw = scopedPos.reduce((sum, p) => {
      const pts = defaults.stop_loss.unit === "percent" ? (p.entry_price * slVal) / 100 : slVal;
      return sum + (pts > 0 ? premiumPointsToUsd(pts, p.abs_size || user?.default_lot_size || 100) : 0);
    }, 0);
    const slUsd = slUsdRaw > 0 ? slUsdRaw : null;
    const slTriggerPts = slPts > 0 ? (isShort ? entryCombinedPts + slPts : Math.max(0, entryCombinedPts - slPts)) : null;

    const tpVal = Number(defaults.take_profit.value);
    const tpPts = defaults.take_profit.unit === "percent" ? (entryCombinedPts * tpVal) / 100 : tpVal;
    const tpUsdRaw = scopedPos.reduce((sum, p) => {
      const pts = defaults.take_profit.unit === "percent" ? (p.entry_price * tpVal) / 100 : tpVal;
      return sum + (pts > 0 ? premiumPointsToUsd(pts, p.abs_size || user?.default_lot_size || 100) : 0);
    }, 0);
    const tpUsd = tpUsdRaw > 0 ? tpUsdRaw : null;
    const tpTriggerPts = tpPts > 0 ? (isShort ? Math.max(0, entryCombinedPts - tpPts) : entryCombinedPts + tpPts) : null;

    return {
      exactSlPrice: triggers?.sl.length === 1 ? triggers.sl[0] : null,
      exactTpPrice: triggers?.tp.length === 1 ? triggers.tp[0] : null,
      slUsd,
      slPts,
      slTriggerPts,
      slLabel: defaults.stop_loss.unit === "percent" ? `${defaults.stop_loss.value}%` : `${defaults.stop_loss.value} pts`,
      tpUsd,
      tpPts,
      tpTriggerPts,
      tpLabel: defaults.take_profit.unit === "percent" ? `${defaults.take_profit.value}%` : `${defaults.take_profit.value} pts`,
      markCombinedPts,
    };
  }, [active.data?.positions, active.data?.open_orders, intradaySymbol, user]);

  const aiModule: AiModule =
    tab === "active"
      ? "portfolio_active"
      : tab === "history"
        ? "portfolio_history"
        : "portfolio_overview";

  function getAiContext(): Record<string, unknown> {
    if (tab === "active") {
      return {
        btc_spot_usd: spotDisplay,
        xaut_spot_usd: xautSpotDisplay,
        currency,
        total_unrealized_pnl_usd: portfolioUnrealizedPnl,
        tracked_symbol: intradaySymbol || "All Positions",
        positions: active.data?.positions ?? [],
        intraday_stats: activeStats ?? null,
        intraday_samples_count: activeSeriesRaw.length,
        latest_sample: activeSeriesRaw.at(-1) ?? null,
      };
    }
    if (tab === "history") {
      return {
        currency,
        filters: { histStart, histEnd, histSymbol, histSide, histContractType },
        summary: history.data?.summary ?? null,
        recent_orders: (history.data?.orders ?? []).slice(0, 12),
        recent_fills: (history.data?.fills ?? []).slice(0, 12),
      };
    }
    return {
      currency,
      btc_spot_usd: spotDisplay,
      xaut_spot_usd: xautSpotDisplay,
      summary: overview.data?.summary ?? null,
      net_greeks: overview.data?.net_greeks ?? null,
      by_contract_type: overview.data?.charts.by_contract_type ?? [],
      recent_daily_ledger: (overview.data?.daily_ledger ?? []).slice(0, 10),
    };
  }
  const intradaySymbolOptions = useMemo(() => {
    const syms = new Set<string>(intraday.data?.tracked_symbols ?? []);
    for (const pos of active.data?.positions ?? []) syms.add(pos.symbol);
    return [
      { value: "", label: "All Positions (Unrealized P&L)" },
      ...Array.from(syms).sort().map((s) => ({ value: s, label: s })),
    ];
  }, [intraday.data?.tracked_symbols, active.data?.positions]);

  const sum = overview.data?.summary;
  const liveData = !hasSyncError && (tab === "overview" ? Boolean(overview.data) : tab === "active" ? Boolean(active.data) : Boolean(history.data));
  const spotStrip: StripItem[] = [
    ...(spotDisplay != null ? [{ icon: "activity" as const, value: formatMoney(spotDisplay, "USD"), label: "BTC spot" }] : []),
    ...(xautSpotDisplay != null ? [{ icon: "layers" as const, value: formatMoney(xautSpotDisplay, "USD"), label: "Gold spot" }] : []),
  ];
  const strip: StripItem[] =
    tab === "overview" && sum ? [
      { icon: "portfolio", value: fmtAcct(sum.available_balance_usd), label: "Available" },
      { ring: (sum.margin_utilization_pct ?? 0) / 100, value: fmtAcct(sum.blocked_margin_usd), label: "Margin in use" },
      { icon: "activity", value: sum.open_positions_count, label: "Open positions" },
    ]
    : tab === "active" && active.data ? [
      { icon: "activity", value: active.data.positions.length, label: "Open positions" },
      { icon: "clock", value: active.data.open_orders?.length ?? 0, label: "Working orders" },
      ...spotStrip,
    ]
    : tab === "history" && history.data ? [
      { icon: "history", value: history.data.summary.fills_count, label: "Executed fills" },
      { icon: "database", value: history.data.summary.orders_count, label: "Orders synced" },
      { ring: history.data.summary.wins + history.data.summary.losses ? history.data.summary.wins / (history.data.summary.wins + history.data.summary.losses) : 0,
        value: <>{history.data.summary.wins}<small>W / {history.data.summary.losses}L</small></>, label: "Win / loss" },
    ]
    : spotStrip;

  const heroCard =
    tab === "overview" && sum ? (
      <HeroCard live={liveData} label="Delta wallet" tag={currency}
        value={<Amount text={fmtAcct(sum.total_balance_usd)} />}
        delta={<Delta value={hideBalances ? null : sum.unrealized_pnl_usd} suffix="unrealized">{fmtAcct(sum.unrealized_pnl_usd, true)}</Delta>}
        foot={<>Avail {fmtAcct(sum.available_balance_usd)} · Deposits {fmtAcct(sum.total_deposits_usd)}
          {sum.total_withdrawals_usd > 0 ? ` · Withdrawn ${fmtAcct(sum.total_withdrawals_usd)}` : " · No withdrawals"}</>}
      />
    ) : tab === "active" && active.data ? (
      <HeroCard live={liveData} label="Open P&L" tag={currency}
        value={<Amount text={portfolioUnrealizedPnl == null ? fmtAcct(0, true) : fmtAcct(portfolioUnrealizedPnl, true)} />}
        delta={<Delta value={hideBalances ? null : dayNetRealizedUsd} suffix="realized today">{fmtAcct(dayNetRealizedUsd, true)}</Delta>}
        foot={`${active.data.positions.length} position${active.data.positions.length === 1 ? "" : "s"} · refreshes every 2s`}
      />
    ) : tab === "history" && history.data ? (
      <HeroCard live={liveData} label="Net P&L" tag={currency}
        value={<Amount text={fmtAcct(history.data.summary.net_pnl_usd, true)} />}
        delta={<Delta value={history.data.summary.wins - history.data.summary.losses} suffix="wins / losses">{history.data.summary.wins}W / {history.data.summary.losses}L</Delta>}
        foot="In the current filter range"
      />
    ) : undefined;

  const dailyPnl = overview.data?.charts.daily_pnl ?? [];
  const last7 = dailyPnl.slice(-7);

  return (
    <div className="g-page pf-page">
      <PageHero
        kicker={<>{todayLine()} · Delta Exchange India portfolio</>}
        title={tab === "overview" ? "Account overview" : tab === "active" ? "Open positions" : "Trade history"}
        subtitle={tab === "overview" ? "Balances, exposure, and daily account performance." : tab === "active" ? "Monitor open Delta positions and intraday P&L." : "Review executed fills and their realized P&L."}
        actions={
          <>
            <nav className="mode-tabs" aria-label="Portfolio sub-modules">
              <Link to="/portfolio" aria-current={tab === "overview" ? "page" : undefined} className={tab === "overview" ? "tab-pill is-active" : "tab-pill"}>
                <Icon name="portfolio" width="14" height="14" /> Overview
              </Link>
              <Link to="/portfolio/active" aria-current={tab === "active" ? "page" : undefined} className={tab === "active" ? "tab-pill is-active" : "tab-pill"}>
                <Icon name="activity" width="14" height="14" /> Open positions
              </Link>
              <Link to="/portfolio/history" aria-current={tab === "history" ? "page" : undefined} className={tab === "history" ? "tab-pill is-active" : "tab-pill"}>
                <Icon name="history" width="14" height="14" /> Trade history
              </Link>
            </nav>
            <div className="pf-tools">
              <CustomSelect
                compact
                ariaLabel="Portfolio currency"
                value={currency}
                onChange={(v) => setCurrency(v as DisplayCurrency)}
                options={[
                  { value: "USD", label: "USD ($)" },
                  { value: "INR", label: "INR (₹)" },
                ]}
              />
              <button
                type="button"
                className="g-round"
                onClick={toggleHideBalances}
                aria-label={hideBalances ? "Show balances and P&L" : "Hide balances and P&L"}
                title={hideBalances ? "Show balances & P&L" : "Hide balances & P&L"}
              >
                <Icon name={hideBalances ? "eyeOff" : "eye"} width="16" height="16" />
              </button>
              <button
                type="button"
                className="button g-btn-glass pf-refresh"
                onClick={refreshActiveTab}
                title={hasSyncError ? "Sync error, click to retry" : isRefreshing ? "Syncing live data…" : "Live data synced, click to refresh"}
              >
                <span aria-hidden="true" className={`pf-sync ${hasSyncError ? "is-error" : isRefreshing ? "is-busy" : ""}`} />
                <Icon name="refresh" width="14" height="14" /> Refresh
              </button>
              <AiAdvisorControl key={aiModule} module={aiModule} getContext={getAiContext} />
            </div>
          </>
        }
        strip={strip}
        aside={heroCard}
      />

      {actionNotice && <Notice kind={actionNotice.kind}>{actionNotice.text}</Notice>}

      {/* SUB-MODULE 1: OVERVIEW & PORTFOLIO GRAPHS */}
      {tab === "overview" && (
        !hasDelta ? (
          <MissingDeltaKeyCard onOpenKeys={onOpenKeys} />
        ) : overview.isPending ? (
          <Panel><DataState kind="loading" title="Loading Delta Exchange portfolio & ledger reconciliation…" /></Panel>
        ) : overview.isError ? (
          <Panel><DataError error={overview.error} retry={() => void overview.refetch()} title="Could not load Delta portfolio" /></Panel>
        ) : overview.data && sum && (
          <>
            <Bento cols="repeat(3, minmax(0, 1fr))">
              <KpiCard
                title="Blocked margin"
                icon="lock"
                viz={<SegBar value={(sum.margin_utilization_pct ?? 0) / 100} label="Margin utilization" />}
                value={<Amount text={fmtAcct(sum.blocked_margin_usd)} />}
                foot={`${sum.margin_utilization_pct}% utilization`}
              />
              <KpiCard
                title="Unrealized P&L"
                icon="trendUp"
                tone={hideBalances ? undefined : toneOf(sum.unrealized_pnl_usd)}
                value={<Amount text={fmtAcct(sum.unrealized_pnl_usd, true)} />}
                foot={`${sum.open_positions_count} open · ${sum.open_orders_count} working`}
              />
              <KpiCard
                title="Net trading P&L"
                icon="dollar"
                viz={!hideBalances && last7.length > 0 ? <MiniBars data={last7.map((d) => d.net_pnl_usd)} labels={last7.map((d) => d.date.slice(8))} /> : undefined}
                tone={hideBalances ? undefined : toneOf(sum.net_realized_pnl_usd)}
                value={<Amount text={fmtAcct(sum.net_realized_pnl_usd, true)} />}
                foot={`Gross ${fmtAcct(sum.realized_pnl_usd, true)} − fees ${fmtAcct(sum.total_fees_usd)}`}
              />
              <KpiCard
                title="Orders accuracy"
                icon="target"
                viz={<Gauge value={sum.win_rate_pct == null ? null : sum.win_rate_pct / 100} label={`Win rate ${sum.win_rate_pct ?? "unknown"}%`} />}
                value={sum.win_rate_pct != null ? `${sum.win_rate_pct}%` : "—"}
                foot={`Orders gross ${fmtAcct(sum.orders_realized_gross_usd, true)} · PF ${sum.profit_factor ?? "—"}`}
              />
              <KpiCard
                title="Net portfolio greeks"
                icon="pie"
                value={overview.data.net_greeks ? `Δ ${(overview.data.net_greeks.delta ?? 0).toFixed(4)}` : "—"}
                foot={overview.data.net_greeks
                  ? `Θ ${(overview.data.net_greeks.theta ?? 0).toFixed(2)} · ν ${(overview.data.net_greeks.vega ?? 0).toFixed(2)}`
                  : "No active options"}
              />
              <KpiCard
                title="Reconciled ledger"
                icon="listCheck"
                value={<>{sum.orders_sampled}<span className="g-cents"> orders</span></>}
                foot={`Wallet ledger + ${sum.fills_sampled} recent fills`}
              />
            </Bento>

            <Panel className="pf-viewbar" title="Portfolio analysis" subtitle="Performance curves, the day-wise ledger, or wallets by asset."
              action={<WorkspaceViews label="Portfolio analysis" value={overviewView} onChange={selectView}
                options={[{ value: "performance", label: "Performance" }, { value: "ledger", label: "Daily ledger" }, { value: "wallets", label: "Wallets & contracts" }]} />} />

            {overviewView === "performance" && (overview.data.charts.equity_curve.length > 0 ? (
              <Bento cols="minmax(0, 1fr) minmax(0, 1fr)">
                <Panel id="pf-balance-curve" title={`Closing balance (${currency})`} subtitle="End-of-day IST wallet balance">
                  <div className="chart-frame" aria-label="Closing balance curve">
                    <ResponsiveContainer width="100%" height={250}>
                      <AreaChart data={overview.data.charts.balance_curve}>
                        <defs>
                          <linearGradient id="portBalGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                        <YAxis domain={["auto", "auto"]} width={78} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtAcct(Number(v))} />
                        <Tooltip {...tipProps}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [fmtAcct(v), "Closing balance"]}
                        />
                        <Area type="monotone" dataKey="closing_balance_usd" stroke="var(--accent)" strokeWidth={2} fill="url(#portBalGrad)" isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </Panel>

                <Panel id="pf-daily-pnl" title={`Daily realized net P&L (${currency})`} subtitle="Click a bar to inspect that day's trades">
                  <div className="chart-frame" aria-label="Daily realized P&L bar chart">
                    <ResponsiveContainer width="100%" height={250}>
                      <BarChart
                        data={overview.data.charts.daily_pnl}
                        onClick={(state) => {
                          const d = (state as { activeLabel?: string })?.activeLabel;
                          if (d) setSelectedDay(d);
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                        <YAxis width={78} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtAcct(Number(v))} />
                        <ReferenceLine y={0} stroke="var(--border-control)" />
                        <Tooltip {...tipProps}
                          cursor={{ fill: "var(--accent-soft)" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [fmtAcct(v, true), "Daily net P&L"]}
                        />
                        <Bar dataKey="net_pnl_usd" radius={[6, 6, 6, 6]} maxBarSize={14} cursor="pointer" isAnimationActive={false}>
                          {overview.data.charts.daily_pnl.map((entry) => (
                            <Cell key={entry.date} fill={entry.net_pnl_usd >= 0 ? "var(--gain)" : "var(--loss)"} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Panel>
              </Bento>
            ) : (
              <Panel>
                <Empty icon="activity" title="No ledger activity synced yet" detail="Once deposits or trades occur on Delta Exchange, your daily balance and P&L curves appear automatically." />
              </Panel>
            ))}

            {overviewView === "ledger" && (
              <Panel
                id="pf-ledger"
                title={`Day-Wise Account Balance & Trading Ledger (${overview.data.daily_ledger.length} days)`}
                subtitle="Daily opening and closing wallet balances reconciled with deposits, settlements, order P&L, and fees. Click any date to inspect that day's trades and 1-minute equity timeline."
              >
                {overview.data.daily_ledger.length === 0 ? (
                  <Empty icon="calendar" title="No daily records yet" />
                ) : (
                  <>
                  <div className="scroll">
                    <table className="mobile-cards">
                      <thead>
                        <tr>
                          <SortTh label="Date (IST)" sortKey="date" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} />
                          <SortTh label="Opening bal" sortKey="opening" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Deposits" sortKey="deposits" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Withdrawals" sortKey="withdrawals" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Gross trade P&L" sortKey="gross" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Fees" sortKey="fees" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Net P&L" sortKey="net" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Closing bal" sortKey="closing" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <SortTh label="Trades (W/L)" sortKey="trades" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                          <th scope="col" aria-label="Actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerTable.pagedRows.map((d) => (
                          <tr
                            key={d.date}
                            className="clickable-row"
                            onClick={() => setSelectedDay(d.date)}
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedDay(d.date);
                              }
                            }}
                          >
                            <td data-label="Date (IST)"><strong>{displayDate(d.date)}</strong></td>
                            <td data-label="Opening bal" className="num">{fmtAcct(d.opening_balance_usd)}</td>
                            <td data-label="Deposits" className="num">{d.deposits_usd ? fmtAcct(d.deposits_usd, true) : "—"}</td>
                            <td data-label="Withdrawals" className={d.withdrawals_usd ? "num loss" : "num"}>{d.withdrawals_usd ? fmtAcct(-d.withdrawals_usd, true) : "—"}</td>
                            <td data-label="Gross trade P&L" className={["num", toneClass(d.gross_pnl_usd)].join(" ")}>{fmtAcct(d.gross_pnl_usd, true)}</td>
                            <td data-label="Fees" className="num">{fmtAcct(d.fees_usd)}</td>
                            <td data-label="Net P&L" className={["num", toneClass(d.net_pnl_usd)].join(" ")}>
                              <strong>{fmtAcct(d.net_pnl_usd, true)}</strong>
                            </td>
                            <td data-label="Closing bal" className="num"><strong>{fmtAcct(d.closing_balance_usd)}</strong></td>
                            <td data-label="Trades (W/L)" className="num">{d.trade_count} ({d.wins}W/{d.losses}L)</td>
                            <td className="num actions-cell">
                              <button
                                type="button"
                                className="secondary row-action"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedDay(d.date);
                                }}
                              >
                                Day trades →
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    page={ledgerTable.page}
                    totalPages={ledgerTable.totalPages}
                    totalRows={ledgerTable.totalRows}
                    pageSize={ledgerTable.pageSize}
                    onPageChange={ledgerTable.setPage}
                    onPageSizeChange={ledgerTable.setPageSize}
                  />
                  </>
                )}
              </Panel>
            )}

            {overviewView === "wallets" && (
              <Bento cols="minmax(0, 1fr) minmax(0, 1fr)">
                <Panel id="pf-wallets" title="Wallet Balances" subtitle="Current Delta wallet assets: balance, available, and blocked margin.">
                  {overview.data.balances.length ? (
                    <Rows label="Wallet balances">
                      {overview.data.balances.map((b) => (
                        <Row
                          key={b.asset_symbol}
                          lead={<Avatar name={b.asset_symbol} />}
                          title={`${b.asset_symbol} wallet`}
                          meta={`Available ${fmtAcct(b.available_balance)} · Blocked ${fmtAcct(b.order_margin + b.position_margin)}`}
                        >
                          <b>{fmtAcct(b.balance)}</b>
                        </Row>
                      ))}
                    </Rows>
                  ) : (
                    <Empty icon="portfolio" title="No wallet assets reported" />
                  )}
                </Panel>
                <Panel id="pf-contracts" title="Contract breakdown" subtitle="Cumulative performance by contract type: trades, gross, and net P&L.">
                  {overview.data.charts.by_contract_type.length ? (
                    <Rows label="Contract breakdown">
                      {overview.data.charts.by_contract_type.map((c) => (
                        <Row
                          key={c.contract_type}
                          lead={<Avatar name={c.contract_type.startsWith("call") ? "C" : c.contract_type.startsWith("put") ? "P" : c.contract_type} />}
                          title={c.contract_type.replaceAll("_", " ").replace(/^./, (ch) => ch.toUpperCase())}
                          meta={`${c.trades ?? c.fills ?? 0} trades · Gross ${fmtAcct(c.gross_pnl_usd, true)}`}
                        >
                          <b className={hideBalances ? undefined : toneClass(c.net_pnl_usd) ? `is-${toneClass(c.net_pnl_usd)}` : undefined}>{fmtAcct(c.net_pnl_usd, true)}</b>
                        </Row>
                      ))}
                    </Rows>
                  ) : (
                    <Empty icon="layers" title="No contract activity yet" />
                  )}
                </Panel>
              </Bento>
            )}
          </>
        )
      )}

      {/* SUB-MODULE 2: ACTIVE TRADES, 1M TRACKER & QUICK EXECUTION */}
      {tab === "active" && (
        !hasDelta ? (
          <MissingDeltaKeyCard onOpenKeys={onOpenKeys} />
        ) : active.isPending ? (
          <Panel><DataState kind="loading" title="Fetching live Delta Exchange positions & 1m intraday tracker…" /></Panel>
        ) : active.isError ? (
          <Panel><DataError error={active.error} retry={() => void active.refetch()} title="Could not load active trades" /></Panel>
        ) : active.data && (
          <>
            <Panel className="pf-viewbar" title="Live trading workspace" subtitle="Positions, today's P&L timeline, or the manual order ticket."
              action={<WorkspaceViews label="Live trading workspace" value={activeView} onChange={selectView}
                options={[{ value: "positions", label: "Positions" }, { value: "timeline", label: "Intraday P&L" }, { value: "ticket", label: "Order ticket" }]} />} />
            {activeView === "positions" && (
              <Panel
                id="pf-positions"
                title={
                  straddleCount > 0
                    ? `Active Positions (${active.data.positions.length} legs · ${straddleCount} straddle${straddleCount === 1 ? "" : "s"})`
                    : `Active Positions (${active.data.positions.length})`
                }
                subtitle="Matching Call + Put legs are grouped as straddles. Click any row or the chart icon to view its 1m P&L curve."
                action={
                  <>
                    {active.data.positions.length > 0 && (() => {
                      const beOn = Boolean(active.data.breakeven_active);
                      const estFee = Number(active.data.breakeven_floor_usd ?? active.data.estimated_fees_usd ?? 0);
                      const openPnl = active.data.positions.reduce((s, p) => s + Number(p.unrealized_pnl_usd || 0), 0);
                      return (
                        <button
                          type="button"
                          className={beOn ? "primary" : "secondary"}
                          disabled={breakevenMut.isPending || user?.trading_mode === "read_only"}
                          style={beOn ? { background: "var(--gain)", borderColor: "var(--gain)", color: "#fff" } : undefined}
                          onClick={() => {
                            if (beOn) {
                              confirm.ask({
                                tone: "warning",
                                title: "Turn off breakeven stop-loss?",
                                description: "Positions will no longer auto-close at the fee-only breakeven floor.",
                                details: [{ label: "Current floor", value: `$${estFee.toFixed(2)}` }],
                                confirmLabel: "Turn off",
                                onConfirm: () => breakevenMut.mutateAsync(false),
                              });
                            } else {
                              confirm.ask({
                                tone: "primary",
                                icon: "shield",
                                title: "Set Fee-Only Breakeven Stop-Loss?",
                                description:
                                  openPnl <= estFee
                                    ? "Warning: your current open P&L is already at or below the total fees. Turning this on may close all open positions immediately."
                                    : "Automatically closes ALL open positions when combined open P&L drops to the exact sum of round-trip fees (no extra buffer).",
                                details: [
                                  { label: "Open positions", value: String(active.data.positions.length) },
                                  { label: "Breakeven floor (fees only)", value: `$${estFee.toFixed(2)}` },
                                  { label: "Current open P&L", value: `$${openPnl.toFixed(2)}` },
                                ],
                                confirmLabel: `Enable Breakeven ($${estFee.toFixed(2)})`,
                                onConfirm: () => breakevenMut.mutateAsync(true),
                              });
                            }
                          }}
                        >
                          {breakevenMut.isPending
                            ? "Updating…"
                            : beOn
                              ? `● Breakeven ON · $${estFee.toFixed(2)}`
                              : `Breakeven (Fee $${estFee.toFixed(2)})`}
                        </button>
                      );
                    })()}
                    {active.data.positions.length > 0 && (
                      <button type="button" className="danger" disabled={closeAllMut.isPending || closeMut.isPending || user?.trading_mode === "read_only"}
                        onClick={() => {
                          const positions = active.data.positions.map(({product_id, size}) => ({product_id, size}));
                          confirm.ask({
                            tone: "danger",
                            icon: "warning",
                            title: "Close all open positions?",
                            description: "Submit reduce-only market close orders for all open live positions on this Delta account. Saved algo schedules remain active.",
                            details: [{label: "Open positions", value: String(positions.length)}],
                            confirmLabel: "Close all trades",
                            onConfirm: () => closeAllMut.mutateAsync(positions),
                          });
                        }}>
                        {closeAllMut.isPending ? "Submitting closes…" : "Close all trades"}
                      </button>
                    )}
                    {active.data.positions.length > 0 && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={sendAiEmailMut.isPending}
                        onClick={() => {
                          const posCount = active.data?.positions.length ?? 0;
                          confirm.ask({
                            tone: "primary",
                            icon: "sparkles",
                            badge: "AI BRIEF EMAIL",
                            title: "Send Active Position AI Brief",
                            description: "Run AI analysis on your open Delta Exchange position(s) and email the HTML report now?",
                            details: [
                              { label: "Open Positions", value: `${posCount} position${posCount === 1 ? "" : "s"}` },
                              {
                                label: "Current P&L",
                                value: fmtAcct(portfolioUnrealizedPnl, true),
                                tone: (portfolioUnrealizedPnl ?? 0) >= 0 ? "gain" : "loss",
                              },
                            ],
                            confirmLabel: "Send AI Email",
                            onConfirm: () => sendAiEmailMut.mutate(),
                          });
                        }}
                        title="Send latest AI trade prediction, P&L behavior & TP/SL email"
                      >
                        <Icon name="sparkles" width="14" height="14" />{" "}
                        {sendAiEmailMut.isPending ? "Sending AI email…" : "Send AI email"}
                      </button>
                    )}
                    {portfolioUnrealizedPnl != null && (
                      <Pill tone={hideBalances ? "neutral" : toneOf(portfolioUnrealizedPnl)}>
                        Current P&amp;L {fmtAcct(portfolioUnrealizedPnl, true)}
                      </Pill>
                    )}
                  </>
                }
              >
                {active.data.positions.length === 0 ? (
                  <Empty icon="activity" title="No open positions" detail="Active positions appear here with real-time unrealized P&L and Greeks once trades are open." />
                ) : (
                  <>
                  <div className="pf-positions-wrap">
                    <table className="mobile-cards pf-positions">
                      <thead>
                        <tr>
                          <SortTh label="Contract" sortKey="symbol" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                          <SortTh label="Side" sortKey="side" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                          <SortTh label="Size" sortKey="size" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                          <SortTh label="Entry" sortKey="entry" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                          <SortTh label="Mark" sortKey="mark" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                          <SortTh label="Open P&L" sortKey="pnl" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                          <SortTh label="Margin" sortKey="margin" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                          <SortTh label="Executed (IST)" sortKey="executed" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                          <SortTh label="Entry spot" sortKey="entry_btc" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                          <SortTh label="Expiry" sortKey="expiry" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                          <th scope="col">SL / TP</th>
                          <th scope="col">Greeks</th>
                          <th scope="col" aria-label="Actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {positionsTable.pagedRows.flatMap((group) => {
                          const renderLegRow = (pos: LivePosition, isLeg = false) => {
                            const triggers = positionTriggers(pos, active.data.open_orders ?? []);
                            const cycle = openCycleBySymbol.get(pos.symbol);
                            const thr = cycle?.exit_thresholds;
                            const hasExchangeSl = triggers.sl.length > 0;
                            const hasExchangeTp = triggers.tp.length > 0;
                            const slVal = thr ? (thr.protected_stop_usd != null ? thr.protected_stop_usd : thr.stop_loss_usd) : null;
                            const tpVal = thr && thr.tp_enabled !== false ? thr.take_profit_usd : null;
                            const autoGrp = defaultSlTpBySymbol.get(pos.symbol);
                            return (
                              <tr
                                key={isLeg ? `leg:${pos.symbol}` : pos.symbol}
                                className={[
                                  "clickable-row",
                                  intradaySymbol === pos.symbol ? "is-selected-row" : "",
                                  isLeg ? "pf-leg-row" : "",
                                ].filter(Boolean).join(" ")}
                                onClick={() => openIntradayGraph(pos.symbol)}
                              >
                                <td data-label="Contract" className="mobile-span-2">
                                  <span className={isLeg ? "pf-sym pf-sym-leg" : "pf-sym"}>
                                    {isLeg && <span className="pf-leg-connector" aria-hidden="true">└</span>}
                                    <Avatar name={pos.symbol.startsWith("P-") || /put/i.test(pos.contract_type) ? "P" : pos.symbol.startsWith("C-") || /call/i.test(pos.contract_type) ? "C" : pos.symbol} size={isLeg ? 22 : 26} />
                                    <strong>{pos.symbol}</strong>
                                  </span>
                                </td>
                                <td data-label="Side"><Pill tone={pos.side === "short" ? "loss" : "gain"}>{pos.side === "short" ? "Short" : "Long"}</Pill></td>
                                <td data-label="Size" className="num">{pos.abs_size}</td>
                                <td data-label="Entry" className="num">{formatMoney(pos.entry_price, currency)}</td>
                                <td data-label="Mark" className="num">{formatMoney(pos.mark_price, currency)}</td>
                                <td data-label="Open P&L" className={["num pf-pnl", toneClass(pos.unrealized_pnl_usd)].join(" ")}>
                                  {fmtAcct(pos.unrealized_pnl_usd, true)}
                                </td>
                                <td data-label="Margin" className="num">{fmtAcct(pos.margin_usd)}</td>
                                <td data-label="Executed (IST)" className="pf-exec">{formatExecutedIst(pos.entry_time_ist)}</td>
                                <td data-label="Entry spot" className="num">
                                  {pos.entry_spot_usd != null ? `$${pos.entry_spot_usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                                </td>
                                <td data-label="Expiry">{pos.expiry_remaining || expiryCountdown(pos.minutes_to_expiry)}</td>
                                <td data-label="SL / TP" className="pf-sltp">
                                  {hasExchangeSl || hasExchangeTp ? (
                                    <>
                                      <div><span className="pf-sltp-k">SL</span> {triggers.sl.map((price) => formatMoney(price, currency)).join(", ") || "—"}</div>
                                      <div><span className="pf-sltp-k">TP</span> {triggers.tp.map((price) => formatMoney(price, currency)).join(", ") || "—"}</div>
                                    </>
                                  ) : thr ? (
                                    isLeg ? (
                                      <div className="muted">Combined</div>
                                    ) : (
                                      <>
                                        <div>
                                          <span className="pf-sltp-k">SL</span>{" "}
                                          <span className={slVal != null && slVal >= 0 ? "gain" : "loss"}>{slVal != null ? fmtAcct(slVal, true) : "—"}</span>
                                        </div>
                                        <div>
                                          <span className="pf-sltp-k">TP</span>{" "}
                                          {thr.tp_enabled === false ? <span className="muted">Off</span> : <span className="gain">{tpVal != null ? fmtAcct(tpVal, true) : "—"}</span>}
                                        </div>
                                      </>
                                    )
                                  ) : autoGrp ? (
                                    isLeg ? (
                                      <div className="muted">Auto 50%</div>
                                    ) : (
                                      <>
                                        <div>
                                          <span className="pf-sltp-k">SL</span>{" "}
                                          <span className="loss">{fmtAcct(autoGrp.sl_usd, true)}</span>
                                        </div>
                                        <div>
                                          <span className="pf-sltp-k">TP</span>{" "}
                                          <span className="gain">{fmtAcct(autoGrp.tp_usd, true)}</span>
                                        </div>
                                      </>
                                    )
                                  ) : (
                                    <>
                                      <div><span className="pf-sltp-k">SL</span> —</div>
                                      <div><span className="pf-sltp-k">TP</span> —</div>
                                    </>
                                  )}
                                </td>
                                <td data-label="Greeks" className="mobile-span-2 pf-greeks">
                                  {pos.greeks ? <>
                                    <div>Δ {pos.greeks.delta.toFixed(3)}</div>
                                    <div>Θ {pos.greeks.theta.toFixed(1)}</div>
                                    <div>ν {pos.greeks.vega.toFixed(1)}</div>
                                  </> : "—"}
                                </td>
                                <td className="actions-cell">
                                  <div className="actions">
                                    <button
                                      type="button"
                                      className="secondary row-action pf-icon-btn"
                                      aria-label="1m graph"
                                      title="1m graph"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openIntradayGraph(pos.symbol);
                                      }}
                                    >
                                      <Icon name="activity" width="14" height="14" />
                                    </button>
                                    <button
                                      type="button"
                                      className="danger row-action"
                                      disabled={closeAllMut.isPending || closeMut.isPending || user?.trading_mode === "read_only"}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setCloseModal(pos);
                                        setCloseSize(String(pos.abs_size));
                                        setCloseType("market_order");
                                        setCloseLimit(String(pos.mark_price));
                                      }}
                                    >
                                      Close
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          };

                          if (group.type === "single") {
                            return [renderLegRow(group.pos, false)];
                          }

                          const isExpanded = Boolean(expandedStraddles[group.key]);
                          const [callLeg, putLeg] = group.legs;
                          const callTrig = positionTriggers(callLeg, active.data.open_orders ?? []);
                          const putTrig = positionTriggers(putLeg, active.data.open_orders ?? []);
                          const slCount = callTrig.sl.length + putTrig.sl.length;
                          const tpCount = callTrig.tp.length + putTrig.tp.length;
                          const cycle = openCycleBySymbol.get(callLeg.symbol) ?? openCycleBySymbol.get(putLeg.symbol);
                          const thr = cycle?.exit_thresholds;
                          const slVal = thr ? (thr.protected_stop_usd != null ? thr.protected_stop_usd : thr.stop_loss_usd) : null;
                          const tpVal = thr && thr.tp_enabled !== false ? thr.take_profit_usd : null;
                          const autoGrp = defaultSlTpBySymbol.get(callLeg.symbol) ?? defaultSlTpBySymbol.get(putLeg.symbol);

                          const straddleRow = (
                            <tr
                              key={group.key}
                              className={["clickable-row pf-straddle-row", isExpanded ? "is-expanded" : ""].filter(Boolean).join(" ")}
                              onClick={() => toggleStraddle(group.key)}
                            >
                              <td data-label="Contract" className="mobile-span-2">
                                <span className="pf-sym">
                                  <button
                                    type="button"
                                    className="pf-expand-btn"
                                    aria-label={isExpanded ? "Collapse straddle legs" : "Expand straddle legs"}
                                    aria-expanded={isExpanded}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleStraddle(group.key);
                                    }}
                                  >
                                    <Icon name={isExpanded ? "chevronDown" : "chevronRight"} width="13" height="13" />
                                  </button>
                                  <span className="pf-straddle-avatars" aria-hidden="true">
                                    <Avatar name="C" size={22} />
                                    <Avatar name="P" size={22} />
                                  </span>
                                  <span className="pf-straddle-title">
                                    <strong>{group.label}</strong>
                                    <span className="pf-straddle-badge">
                                      {cycle ? `${cycle.algo_name} · 2 legs` : "Straddle · 2 legs"}
                                    </span>
                                  </span>
                                </span>
                              </td>
                              <td data-label="Side"><Pill tone={group.side === "short" ? "loss" : "gain"}>{group.side === "short" ? "Short" : "Long"}</Pill></td>
                              <td data-label="Size" className="num">{group.sizeLabel}</td>
                              <td data-label="Entry" className="num">{formatMoney(group.entryPrice, currency)}</td>
                              <td data-label="Mark" className="num">{formatMoney(group.markPrice, currency)}</td>
                              <td data-label="Open P&L" className={["num pf-pnl", toneClass(group.unrealizedPnl)].join(" ")}>
                                {fmtAcct(group.unrealizedPnl, true)}
                              </td>
                              <td data-label="Margin" className="num">{fmtAcct(group.marginUsd)}</td>
                              <td data-label="Executed (IST)" className="pf-exec">{formatExecutedIst(group.entryTimeIst)}</td>
                              <td data-label="Entry spot" className="num">
                                {group.entrySpotUsd != null ? `$${group.entrySpotUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                              </td>
                              <td data-label="Expiry">{group.expiryRemaining || expiryCountdown(group.minutesToExpiry)}</td>
                              <td data-label="SL / TP" className="pf-sltp">
                                {slCount > 0 || tpCount > 0 ? (
                                  <>
                                    <div><span className="pf-sltp-k">SL</span> {slCount > 0 ? `${slCount} order${slCount === 1 ? "" : "s"}` : "—"}</div>
                                    <div><span className="pf-sltp-k">TP</span> {tpCount > 0 ? `${tpCount} order${tpCount === 1 ? "" : "s"}` : "—"}</div>
                                  </>
                                ) : thr ? (
                                  <>
                                    <div>
                                      <span className="pf-sltp-k">SL</span>{" "}
                                      <span className={slVal != null && slVal >= 0 ? "gain" : "loss"}>{slVal != null ? fmtAcct(slVal, true) : "—"}</span>
                                    </div>
                                    <div>
                                      <span className="pf-sltp-k">TP</span>{" "}
                                      {thr.tp_enabled === false ? <span className="muted">Off</span> : <span className="gain">{tpVal != null ? fmtAcct(tpVal, true) : "—"}</span>}
                                    </div>
                                  </>
                                ) : autoGrp ? (
                                  <>
                                    <div>
                                      <span className="pf-sltp-k">SL</span>{" "}
                                      <span className="loss">{fmtAcct(autoGrp.sl_usd, true)}</span>
                                    </div>
                                    <div>
                                      <span className="pf-sltp-k">TP</span>{" "}
                                      <span className="gain">{fmtAcct(autoGrp.tp_usd, true)}</span>
                                    </div>
                                    <div className="muted" style={{ fontSize: "0.66rem" }}>Auto 50%</div>
                                  </>
                                ) : (
                                  <>
                                    <div><span className="pf-sltp-k">SL</span> —</div>
                                    <div><span className="pf-sltp-k">TP</span> —</div>
                                  </>
                                )}
                              </td>
                              <td data-label="Greeks" className="mobile-span-2 pf-greeks">
                                {group.greeks ? <>
                                  <div>Δ {group.greeks.delta.toFixed(3)}</div>
                                  <div>Θ {group.greeks.theta.toFixed(1)}</div>
                                  <div>ν {group.greeks.vega.toFixed(1)}</div>
                                </> : "—"}
                              </td>
                              <td className="actions-cell">
                                <div className="actions">
                                  <button
                                    type="button"
                                    className="secondary row-action pf-icon-btn"
                                    aria-label="1m graph"
                                    title={`1m graph (${callLeg.symbol})`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openIntradayGraph(callLeg.symbol);
                                    }}
                                  >
                                    <Icon name="activity" width="14" height="14" />
                                  </button>
                                  <button
                                    type="button"
                                    className="danger row-action"
                                    disabled={closeAllMut.isPending || closeMut.isPending || user?.trading_mode === "read_only"}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      confirm.ask({
                                        tone: "danger",
                                        icon: "warning",
                                        title: `Close ${group.label} straddle?`,
                                        description: "Submit reduce-only market close orders for both Call and Put legs of this straddle.",
                                        details: [
                                          { label: "Legs", value: `${callLeg.symbol}, ${putLeg.symbol}` },
                                          { label: "Combined P&L", value: fmtAcct(group.unrealizedPnl, true), tone: group.unrealizedPnl >= 0 ? "gain" : "loss" },
                                        ],
                                        confirmLabel: "Close straddle",
                                        onConfirm: () => closeAllMut.mutateAsync(
                                          group.legs.map(({ product_id, size }) => ({ product_id, size })),
                                        ),
                                      });
                                    }}
                                  >
                                    Close
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );

                          return isExpanded
                            ? [straddleRow, renderLegRow(callLeg, true), renderLegRow(putLeg, true)]
                            : [straddleRow];
                        })}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    page={positionsTable.page}
                    totalPages={positionsTable.totalPages}
                    totalRows={positionsTable.totalRows}
                    pageSize={positionsTable.pageSize}
                    onPageChange={positionsTable.setPage}
                    onPageSizeChange={positionsTable.setPageSize}
                  />
                  </>
                )}
              </Panel>
            )}

            {activeView === "timeline" && (
              <Panel
                id="pf-timeline"
                title={intradaySymbol ? `Intraday P&L timeline · ${intradaySymbol}` : "Current day portfolio balance"}
                subtitle={
                  intradaySymbol
                    ? `Minute-by-minute open MTM progress (${activeSeriesRaw.length} samples on ${intraday.data?.date ? displayDate(intraday.data.date) : "today"}).`
                    : `Current day portfolio balance with active-trade dots (${activeSeriesRaw.length} samples on ${intraday.data?.date ? displayDate(intraday.data.date) : "today"}).`
                }
                action={
                  <>
                    <div className="intraday-select-wrap">
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Select tracked trade symbol"
                        value={intradaySymbol}
                        options={intradaySymbolOptions}
                        onChange={setIntradaySymbol}
                      />
                    </div>
                    {intradayDate && (
                      <button type="button" className="ghost row-action" onClick={() => setIntradayDate("")}>
                        Today
                      </button>
                    )}
                  </>
                }
              >
                <dl className="kpis">
                  <div>
                    <dt>{intradaySymbol ? "Unrealized P&L" : "Day net P&L (incl. fees)"}</dt>
                    <dd className={toneClass(totalLiveUnrealizedPnl)}>
                      {totalLiveUnrealizedPnl != null ? fmtAcct(totalLiveUnrealizedPnl, true) : "—"}
                      <small>
                        {intradaySymbol
                          ? intradaySymbol
                          : `Realized ${fmtAcct(dayNetRealizedUsd, true)} (Gross ${fmtAcct(dayGrossRealizedUsd, true)} · Fees ${fmtAcct(dayFeesUsd)}) · Open ${fmtAcct(portfolioUnrealizedPnl ?? 0, true)}`}
                      </small>
                    </dd>
                  </div>
                  <div>
                    <dt>{intradaySymbol ? "Highest unrealized P&L" : "Highest day P&L"}</dt>
                    <dd className={toneClass(activeStats?.peak_usd)}>
                      {activeStats?.peak_usd != null ? fmtAcct(activeStats.peak_usd, true) : "—"}
                      <small>{activeStats?.peak_time_ist ? `at ${activeStats.peak_time_ist} IST` : "Awaiting samples"}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{intradaySymbol ? "Lowest unrealized P&L" : "Lowest day P&L"}</dt>
                    <dd className={toneClass(activeStats?.trough_usd)}>
                      {activeStats?.trough_usd != null ? fmtAcct(activeStats.trough_usd, true) : "—"}
                      <small>{activeStats?.trough_time_ist ? `at ${activeStats.trough_time_ist} IST` : "Awaiting samples"}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{slTpSummary?.exactSlPrice != null ? "Stop loss (order)" : "Approx stop loss"}</dt>
                    <dd className="loss">
                      {slTpSummary?.exactSlPrice != null
                        ? formatMoney(slTpSummary.exactSlPrice, currency)
                        : slTpSummary?.slUsd != null
                          ? `~${fmtAcct(-slTpSummary.slUsd, true)}`
                          : "—"}
                      <small>
                        {slTpSummary?.exactSlPrice != null
                          ? "Exact stop order on Delta"
                          : slTpSummary?.slTriggerPts != null
                            ? `${slTpSummary.slLabel} · Trigger ~${slTpSummary.slTriggerPts.toFixed(0)} pts (Now ${slTpSummary.markCombinedPts.toFixed(0)})`
                            : "Awaiting open position"}
                      </small>
                    </dd>
                  </div>
                  <div>
                    <dt>{slTpSummary?.exactTpPrice != null ? "Take profit (order)" : "Approx take profit"}</dt>
                    <dd className="gain">
                      {slTpSummary?.exactTpPrice != null
                        ? formatMoney(slTpSummary.exactTpPrice, currency)
                        : slTpSummary?.tpUsd != null
                          ? `~${fmtAcct(slTpSummary.tpUsd, true)}`
                          : "—"}
                      <small>
                        {slTpSummary?.exactTpPrice != null
                          ? "Exact reduce-only limit order"
                          : slTpSummary?.tpTriggerPts != null
                            ? `${slTpSummary.tpLabel} · Target ~${slTpSummary.tpTriggerPts.toFixed(0)} pts (Now ${slTpSummary.markCombinedPts.toFixed(0)})`
                            : "Awaiting open position"}
                      </small>
                    </dd>
                  </div>
                </dl>

                {activeSeriesRaw.length > 0 ? (
                  <div className="chart-frame" aria-label="1-minute unrealized profit and loss timeline">
                    <ResponsiveContainer width="100%" height={260}>
                      <AreaChart data={activeSeriesRaw}>
                        <defs>
                          <linearGradient id="intradaySplit" x1="0" y1="0" x2="0" y2="1">
                            <stop offset={activeIntradayOffset} stopColor="var(--gain)" stopOpacity={0.34} />
                            <stop offset={activeIntradayOffset} stopColor="var(--loss)" stopOpacity={0.32} />
                          </linearGradient>
                          <linearGradient id="balanceFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.22} />
                            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                        {!intradaySymbol && activeTradeSpans.map((sp, i) => (
                          <ReferenceArea
                            key={i}
                            x1={sp.start}
                            x2={sp.end}
                            fill="var(--gain)"
                            fillOpacity={0.13}
                            strokeOpacity={0}
                          />
                        ))}
                        <XAxis dataKey={sampleTime} type="number" domain={["dataMin", "dataMax"]} ticks={activeSeriesRaw.map(sampleTime)} tickFormatter={(stamp) => intradayClock.format(stamp)} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                        <YAxis
                          width={78}
                          domain={intradaySymbol ? ["auto", "auto"] : [(min: number) => Math.floor(min - 1), (max: number) => Math.ceil(max + 1)]}
                          tick={{ fontSize: 11, fill: "var(--muted)" }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) => fmtAcct(Number(v), Boolean(intradaySymbol))}
                        />
                        <ReferenceLine y={!intradaySymbol && openingBalanceUsd != null ? openingBalanceUsd : 0} stroke="var(--border-control)" strokeDasharray="3 3" />
                        <Tooltip
                          content={({ active: tipActive, payload }) => {
                            if (!tipActive || !payload?.length) return null;
                            const pt = payload[0].payload as {
                              time_ist?: string;
                              equity_usd?: number;
                              day_pnl_usd?: number;
                              realized_today_usd?: number;
                              fees_today_usd?: number;
                              unrealized_pnl_usd: number;
                              positions_count?: number;
                              active_trades?: string[];
                            };
                            const ptRealized = pt.realized_today_usd ?? dayNetRealizedUsd;
                            const ptFees = pt.fees_today_usd ?? dayFeesUsd;
                            const ptDayPnl = pt.day_pnl_usd ?? (ptRealized + pt.unrealized_pnl_usd);
                            return (
                              <div className="pf-tip">
                                <b>{pt.time_ist} IST</b>
                                {!intradaySymbol && pt.equity_usd != null ? (
                                  <>
                                    <div>Portfolio balance: <strong>{fmtAcct(pt.equity_usd)}</strong></div>
                                    <div>
                                      Day net P&amp;L (incl. fees):{" "}
                                      <strong className={toneClass(ptDayPnl)}>{fmtAcct(ptDayPnl, true)}</strong>
                                    </div>
                                    <small>Realized {fmtAcct(ptRealized, true)} · Fees {fmtAcct(ptFees)} · Open {fmtAcct(pt.unrealized_pnl_usd, true)}</small>
                                  </>
                                ) : (
                                  <div>
                                    {intradaySymbol ? `${intradaySymbol}: ` : "Day progress: "}
                                    <strong className={toneClass(pt.unrealized_pnl_usd)}>{fmtAcct(pt.unrealized_pnl_usd, true)}</strong>
                                  </div>
                                )}
                                {!intradaySymbol && (
                                  <small className="pf-tip-sep">
                                    {pt.active_trades?.length
                                      ? <>Active: {pt.active_trades.join(", ")}</>
                                      : "Active: flat (no open trades)"}
                                  </small>
                                )}
                              </div>
                            );
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey={seriesMetricKey}
                          stroke={!intradaySymbol ? "var(--accent)" : (pointValue(activeSeriesRaw.at(-1)) >= 0 ? "var(--gain)" : "var(--loss)")}
                          strokeWidth={2.2}
                          fill={!intradaySymbol ? "url(#balanceFill)" : "url(#intradaySplit)"}
                          dot={(props: { cx?: number; cy?: number; index?: number }) => {
                            const { cx, cy, index } = props;
                            if (cx == null || cy == null || index == null || intradaySymbol) return <g key={index} />;
                            if (spanBoundarySet.entries.has(index)) {
                              return <circle key={index} cx={cx} cy={cy} r={4.5} fill="var(--gain)" stroke="var(--surface)" strokeWidth={1.75} />;
                            }
                            if (spanBoundarySet.exits.has(index)) {
                              return <circle key={index} cx={cx} cy={cy} r={4.5} fill="var(--warn)" stroke="var(--surface)" strokeWidth={1.75} />;
                            }
                            return <g key={index} />;
                          }}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <Empty
                    icon="clock"
                    title="No active position timeline yet"
                    detail="When trades are open, intraday mark-to-market points accumulate automatically every minute."
                  />
                )}
              </Panel>
            )}

            {activeView === "ticket" && (
              <Panel id="pf-ticket" className="pf-ticket" title="Place live order ticket" subtitle="Submit an order directly to Delta Exchange India using your saved API key."
                action={<>
                  <Pill tone={ticketNormalize ? "accent" : "neutral"}>
                    {ticketNormalize ? "Lot balancing: ON" : "Lot balancing: OFF (Fixed)"}
                  </Pill>
                  <Pill tone={ticketBlocked ? "warn" : "loss"}>{ticketBlocked ? "Submission locked" : "Real money"}</Pill>
                </>}>
                <form
                  className="form"
                  onSubmit={(e: FormEvent) => {
                    e.preventDefault();
                    if (ticketBlocked || placeMut.isPending || straddleMut.isPending) return;
                    const pid = Number(ticketProductId);
                    if (!pid) {
                      setActionNotice({ kind: "error", text: "Select an active option or enter a numeric product ID." });
                      return;
                    }
                    if (ticketIsBalanced) {
                      const pairPid = Number(ticketPairProductId);
                      const total = Math.round(Number(ticketSize) || 0);
                      if (!pairPid) {
                        setActionNotice({ kind: "error", text: "Select or enter the paired Put (PE) Product ID for equal-premium balancing." });
                        return;
                      }
                      if (total < 2) {
                        setActionNotice({ kind: "error", text: "Total lots must be at least 2 to split across CE and PE." });
                        return;
                      }
                      const lb = ticketPreviewQuery.data;
                      confirm.ask({
                        tone: "danger",
                        icon: "zap",
                        badge: "BALANCED STRADDLE ORDER",
                        title: "Submit Balanced CE/PE Straddle",
                        description: `Splits ${total.toLocaleString("en-IN")} total lots across Call (#${pid}) and Put (#${pairPid}) using live Delta mark prices.`,
                        details: [
                          { label: "Call / Put IDs", value: `#${pid} / #${pairPid}`, tone: "mono" },
                          {
                            label: "Approx Split",
                            value: lb
                              ? `${lb.ce_lots} CE (${lb.ce_btc_qty.toFixed(3)} BTC · $${lb.ce_premium_value_usd.toFixed(2)}) / ${lb.pe_lots} PE (${lb.pe_btc_qty.toFixed(3)} BTC · $${lb.pe_premium_value_usd.toFixed(2)})`
                              : `${total} total lots (balanced at submission)`,
                          },
                          { label: "Order Type", value: ticketType === "limit_order" ? `Limit ($${ticketLimit} / $${ticketPairLimit})` : "MARKET" },
                          { label: "Leverage", value: `${ticketLeverage}×` },
                        ],
                        note: "Executes both legs with atomic rollback if either leg fails.",
                        confirmLabel: `Submit ${ticketSide.toUpperCase()} Straddle`,
                        onConfirm: () => {
                          straddleMut.mutate({
                            call_product_id: pid,
                            put_product_id: pairPid,
                            side: ticketSide,
                            normalize_lots: true,
                            total_lots: total,
                            normalize_price_source: "mark",
                            order_type: ticketType,
                            call_limit_price: ticketType === "limit_order" ? ticketLimit : undefined,
                            put_limit_price: ticketType === "limit_order" ? ticketPairLimit : undefined,
                            reduce_only: false,
                            leverage: Number(ticketLeverage) || undefined,
                          });
                        },
                      });
                      return;
                    }
                    const contract = activeContractOptions.find(option => option.value === ticketProductId)?.label.split(" (")[0];
                    const priceText = ticketType === "limit_order" ? `Limit $${ticketLimit}` : "MARKET";
                    confirm.ask({
                      tone: "danger",
                      icon: "zap",
                      badge: "REAL MONEY ORDER",
                      title: "Submit Live Order to Delta Exchange",
                      description: `Confirm live ${ticketSide.toUpperCase()} execution for ${contract || `product #${pid}`}.`,
                      details: [
                        { label: "Contract", value: contract ? `${contract} (#${pid})` : `#${pid}`, tone: "mono" },
                        {
                          label: "Side & Size",
                          value: `${ticketSide.toUpperCase()} ${ticketSize} lots`,
                          tone: ticketSide === "buy" ? "gain" : "loss",
                        },
                        { label: "Order Type", value: priceText, tone: "mono" },
                        {
                          label: "Leverage / Mode",
                          value: `${ticketLeverage}×${ticketReduce ? " · Reduce-only" : " · Exposure"}`,
                        },
                      ],
                      note: ticketReduce
                        ? "Reduce-only order will only decrease existing exposure and cannot open a reverse position."
                        : "Warning: Live order executes with real account margin on api.india.delta.exchange.",
                      confirmLabel: `Submit ${ticketSide.toUpperCase()} Order`,
                      onConfirm: () => {
                        placeMut.mutate({
                          product_id: pid,
                          side: ticketSide,
                          size: Number(ticketSize),
                          order_type: ticketType,
                          limit_price: ticketType === "limit_order" ? ticketLimit : undefined,
                          reduce_only: ticketReduce,
                          leverage: Number(ticketLeverage) || undefined,
                        });
                      },
                    });
                  }}
                >
                  <div className="pf-ticket-switches">
                    <div className="pf-field">
                      <span>Side</span>
                      <Segmented label="Order side" value={ticketSide} onChange={setTicketSide}
                        options={[{ value: "sell", label: "Sell (short)" }, { value: "buy", label: "Buy (long)" }]} />
                    </div>
                    <div className="pf-field">
                      <span>Order type</span>
                      <Segmented label="Order type" value={ticketType} onChange={setTicketType}
                        options={[{ value: "limit_order", label: "Limit" }, { value: "market_order", label: "Market" }]} />
                    </div>
                  </div>
                  <div className="fields">
                    <label>
                      {ticketIsBalanced ? "Call (CE) contract" : "Active position contract"}
                      <CustomSelect
                        ariaLabel="Select active position contract"
                        value={ticketProductId}
                        options={activeContractOptions}
                        placeholder={activeContractOptions.length ? "Select open position…" : "No open positions, enter ID"}
                        onChange={setTicketProductId}
                      />
                    </label>
                    <label>
                      {ticketIsBalanced ? "Call (CE) Product ID" : "Or Product ID"}
                      <input type="number" min="1" value={ticketProductId} onChange={(e) => setTicketProductId(e.target.value)} placeholder="e.g. 162083" />
                    </label>
                    {ticketIsBalanced && (
                      <label>
                        Put (PE) Product ID
                        <input type="number" min="1" required value={ticketPairProductId} onChange={(e) => setTicketPairProductId(e.target.value)} placeholder="e.g. 162084" />
                      </label>
                    )}
                    <label>
                      {ticketIsBalanced ? "Total Lots (CE + PE)" : "Size (contracts)"}
                      <input type="number" min={ticketIsBalanced ? "2" : "1"} required value={ticketSize} onChange={(e) => setTicketSize(e.target.value)} />
                    </label>
                    <label>
                      Leverage (1x–200x)
                      <input type="number" min="1" max="200" value={ticketLeverage} onChange={(e) => setTicketLeverage(e.target.value)} />
                    </label>
                    {ticketType === "limit_order" && (
                      <label>
                        {ticketIsBalanced ? "Call Limit Price (USD)" : "Limit Price (USD)"}
                        <input type="number" min="0.01" step="0.01" required value={ticketLimit} onChange={(e) => setTicketLimit(e.target.value)} />
                      </label>
                    )}
                    {ticketIsBalanced && ticketType === "limit_order" && (
                      <label>
                        Put Limit Price (USD)
                        <input type="number" min="0.01" step="0.01" required value={ticketPairLimit} onChange={(e) => setTicketPairLimit(e.target.value)} />
                      </label>
                    )}
                  </div>
                  {ticketIsBalanced && (
                    <div className="hint" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {ticketPreviewQuery.data ? (
                        <>
                          Approx split (mark):{" "}
                          <strong>{ticketPreviewQuery.data.ce_lots.toLocaleString("en-IN")} CE</strong>{" "}
                          ({ticketPreviewQuery.data.ce_btc_qty.toFixed(3)} BTC · ${ticketPreviewQuery.data.ce_premium_value_usd.toFixed(2)}) ·{" "}
                          <strong>{ticketPreviewQuery.data.pe_lots.toLocaleString("en-IN")} PE</strong>{" "}
                          ({ticketPreviewQuery.data.pe_btc_qty.toFixed(3)} BTC · ${ticketPreviewQuery.data.pe_premium_value_usd.toFixed(2)}) ·{" "}
                          Diff ${ticketPreviewQuery.data.premium_imbalance_usd.toFixed(2)}
                        </>
                      ) : ticketPreviewQuery.isError ? (
                        "Enter valid Call & Put Product IDs to preview the equal-premium lot split."
                      ) : (
                        "Equal-premium lot balancing is ON (default): enter Call & Put IDs and Total Lots to preview the split."
                      )}
                    </div>
                  )}
                  <div className="actions spread pf-ticket-foot">
                    <label className="check">
                      <input type="checkbox" checked={ticketNormalize} disabled={ticketReduce} onChange={(e) => setTicketNormalize(e.target.checked)} />
                      Normalize CE/PE lots (equal premium)
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={ticketReduce} onChange={(e) => setTicketReduce(e.target.checked)} />
                      Reduce-only
                    </label>
                    {(() => {
                      const pid = Number(ticketProductId);
                      const qty = Math.max(0, Number(ticketSize) || 0);
                      const matched = Number.isFinite(pid)
                        ? active.data?.positions?.find((p) => p.product_id === pid)
                        : undefined;
                      if (ticketReduce && matched && qty > 0) {
                        const remaining = Math.max(0, matched.abs_size - qty);
                        return (
                          <span className="hint">
                            Intended remaining position on {matched.symbol}:{" "}
                            <strong>{remaining === 0 ? "0 (Flat)" : `${matched.side} ${remaining}`}</strong>
                          </span>
                        );
                      }
                      return null;
                    })()}
                    {ticketBlocked && <span className="hint">{ticketBlocked}</span>}
                    {unconfirmedTicket && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          confirm.ask({
                            tone: "warning",
                            icon: "shield",
                            badge: "RECONCILIATION",
                            title: "Unlock Live Order Ticket",
                            description: "Confirm that you checked open orders, fills, and positions directly on Delta Exchange.",
                            note: "Unlocking clears the duplicate-order safeguard after a server timeout or HTTP 5xx error.",
                            confirmLabel: "Unlock Ticket",
                            onConfirm: () => setUnconfirmedTicket(false),
                          })
                        }
                      >
                        I checked the order outcome on Delta
                      </button>
                    )}
                    <button type="submit" disabled={Boolean(ticketBlocked) || placeMut.isPending || straddleMut.isPending}>
                      {placeMut.isPending || straddleMut.isPending
                        ? "Submitting…"
                        : ticketIsBalanced
                          ? "Submit Balanced Straddle"
                          : "Submit Live Order"}
                    </button>
                  </div>
                </form>
              </Panel>
            )}
          </>
        )
      )}

      {/* SUB-MODULE 3: TRADE HISTORY & FILLS LEDGER */}
      {tab === "history" && (
        !hasDelta ? (
          <MissingDeltaKeyCard onOpenKeys={onOpenKeys} />
        ) : (
          <>
            {history.data && (
              <Bento cols="repeat(3, minmax(0, 1fr))">
                <KpiCard title="Executed fills" icon="listCheck" value={history.data.summary.fills_count.toLocaleString()} foot={`${history.data.summary.orders_count} orders synced`} />
                <KpiCard title="Realized P&L" icon="trendUp" tone={hideBalances ? undefined : toneOf(history.data.summary.realized_pnl_usd)}
                  value={<Amount text={fmtAcct(history.data.summary.realized_pnl_usd, true)} />} foot="Before fees" />
                <KpiCard title="Total fees" icon="dollar" value={<Amount text={fmtAcct(history.data.summary.total_fees_usd)} />} foot="Exchange commissions" />
              </Bento>
            )}
            <Panel
              id="pf-history"
              title="Trade & order history"
              subtitle="Call and put orders placed together are combined into one straddle or strangle. Click a row to see its legs."
              action={
                history.data && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      downloadCsv(
                        (histTab === "fills" ? history.data.fills : history.data.orders.map((o) => ({
                          ...o, exit_reason: exitOf(o.id, orderById.get(String(o.id)))?.detail ?? "",
                        }))) as unknown as Record<string, unknown>[],
                        `delta-${histTab}-history.csv`,
                      )
                    }
                  >
                    <Icon name="download" width="15" height="15" /> Export CSV
                  </button>
                )
              }
            >
              <div className="pf-filters">
                <WorkspaceViews label="History records" value={histTab} onChange={setHistTab}
                  options={[{ value: "orders", label: "Trades & orders" }, { value: "fills", label: "Execution fills" }]} />
                <FilterDialog title="History filters"
                  value={{ side: histSide, contract: histContractType, start: histStart, end: histEnd, symbol: histSymbol }}
                  summary={String([histSide, histContractType, histStart || histEnd, histSymbol].filter(Boolean).length || "")}
                  defaults={{side: "", contract: "", start: "", end: "", symbol: ""}}
                  apply={v => {
                    setHistSide(v.side); setHistContractType(v.contract); setHistStart(v.start);
                    setHistEnd(v.end); setHistSymbol(v.symbol.trim());
                  }}>
                  {(v, change) => <>
                    <Segmented label="Filter history by side" value={v.side} onChange={side => change({...v, side})}
                      options={[{value: "", label: "All sides"}, {value: "sell", label: "Sell"}, {value: "buy", label: "Buy"}]} />
                    <Segmented label="Filter by contract type" value={v.contract} onChange={contract => change({...v, contract})}
                      options={[{value: "", label: "All"}, {value: "call_options", label: "Calls"}, {value: "put_options", label: "Puts"}, {value: "perpetual_futures", label: "Perps"}]} />
                    <ReplayCalendar valueStart={v.start} valueEnd={v.end} onRangeChange={(start, end) => change({...v, start, end})} />
                    <label>Symbol contains<input value={v.symbol} onChange={e => change({...v, symbol: e.target.value})} placeholder="C-BTC-..." /></label>
                  </>}
                </FilterDialog>
              </div>
              {history.isPending ? (
                <DataState kind="loading" title="Loading Delta Exchange trade history…" />
              ) : history.isError ? (
                <DataError error={history.error} retry={() => void history.refetch()} title="Could not load trade history" />
              ) : history.data && (
                histTab === "fills" ? (
                  <>
                  <div className="scroll">
                    <table className="mobile-cards">
                      <thead>
                        <tr>
                          <SortTh label="Time (IST)" sortKey="time" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                          <SortTh label="Symbol" sortKey="symbol" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                          <SortTh label="Side" sortKey="side" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                          <SortTh label="Size" sortKey="size" sort={fillsTable.sort} onSort={fillsTable.toggleSort} num />
                          <SortTh label="Price" sortKey="price" sort={fillsTable.sort} onSort={fillsTable.toggleSort} num />
                          <SortTh label="Role" sortKey="role" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                          <th scope="col">Exit reason / trigger</th>
                          <SortTh label="Commission fee" sortKey="fee" sort={fillsTable.sort} onSort={fillsTable.toggleSort} num />
                        </tr>
                      </thead>
                      <tbody>
                        {fillsTable.pagedRows.map((f) => (
                          <tr key={f.id}>
                            <td data-label="Time (IST)">{displayDateTime(f.created_at)}</td>
                            <td data-label="Symbol"><strong>{f.symbol}</strong></td>
                            <td data-label="Side"><Pill tone={f.side === "sell" ? "loss" : "gain"}>{f.side === "sell" ? "Sell" : "Buy"}</Pill></td>
                            <td data-label="Size" className="num">{f.size}</td>
                            <td data-label="Price" className="num">{formatMoney(f.price, currency)}</td>
                            <td data-label="Role">{f.role || f.fill_type || "—"}</td>
                            <td data-label="Exit reason / trigger">{historyExit([{ id: f.order_id, order: orderById.get(String(f.order_id)) }])}</td>
                            <td data-label="Commission fee" className="num">{fmtAcct(f.fee_usd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    page={fillsTable.page}
                    totalPages={fillsTable.totalPages}
                    totalRows={fillsTable.totalRows}
                    pageSize={fillsTable.pageSize}
                    onPageChange={fillsTable.setPage}
                    onPageSizeChange={fillsTable.setPageSize}
                  />
                  </>
                ) : (
                  <>
                  <div className="scroll">
                    <table className="mobile-cards pf-trades">
                      <thead>
                        <tr>
                          <SortTh label="Time (IST)" sortKey="time" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                          <SortTh label="Symbol" sortKey="symbol" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                          <SortTh label="Side" sortKey="side" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                          <SortTh label="Source" sortKey="source" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                          <SortTh label="State" sortKey="state" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                          <th scope="col">Exit reason / trigger</th>
                          <SortTh label="Size" sortKey="size" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                          <SortTh label="Fill / limit" sortKey="price" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                          <SortTh label="Cashflow" sortKey="cashflow" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                          <SortTh label="Gross P&L" sortKey="gross" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                          <SortTh label="Fees" sortKey="fees" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                          <SortTh label="Net P&L" sortKey="net" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                        </tr>
                      </thead>
                      <tbody>
                        {tradeRows(ordersTable.pagedRows)}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    page={ordersTable.page}
                    totalPages={ordersTable.totalPages}
                    totalRows={ordersTable.totalRows}
                    pageSize={ordersTable.pageSize}
                    onPageChange={ordersTable.setPage}
                    onPageSizeChange={ordersTable.setPageSize}
                  />
                  </>
                )
              )}
            </Panel>
          </>
        )
      )}

      {/* Close Position Confirmation Modal */}
      {closeModal && (
        <ModalBackdrop>
          <section ref={closePosDialogRef} className="panel modal-dialog confirm-dialog confirm-tone-danger" role="dialog" aria-modal="true" aria-labelledby="close-pos-title">
            <header className="modal-head confirm-head">
              <div className="confirm-head-main">
                <span className="confirm-badge confirm-badge-danger" aria-hidden="true">
                  <Icon name="warning" width="18" height="18" />
                </span>
                <div className="confirm-head-copy">
                  <div className="confirm-title-row">
                    <h2 id="close-pos-title">Close {closeModal.symbol}</h2>
                    <span className="pill pill-loss">REDUCE-ONLY</span>
                  </div>
                  <p className="hint confirm-desc">Submit reduce-only {closeModal.side === "short" ? "BUY" : "SELL"} order against current {closeModal.abs_size}-contract position.</p>
                </div>
              </div>
              <button type="button" className="icon-button" aria-label="Close modal" onClick={() => setCloseModal(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                closeMut.mutate({
                  product_id: closeModal.product_id,
                  current_size: closeModal.size,
                  close_size: Number(closeSize),
                  order_type: closeType,
                  limit_price: closeType === "limit_order" ? closeLimit : undefined,
                });
              }}
            >
              <div className="fields">
                <label>
                  Contracts to close
                  <input type="number" min="1" max={closeModal.abs_size} required value={closeSize} onChange={(e) => setCloseSize(e.target.value)} />
                </label>
                <label>
                  Order type
                  <CustomSelect
                    ariaLabel="Close order type"
                    value={closeType}
                    onChange={(v) => setCloseType(v as "market_order" | "limit_order")}
                    options={[
                      { value: "market_order", label: "Market (Immediate)" },
                      { value: "limit_order", label: "Limit Order" },
                    ]}
                  />
                </label>
                {closeType === "limit_order" && (
                  <label>
                    Limit price (USD)
                    <input type="number" min="0.01" step="0.01" required value={closeLimit} onChange={(e) => setCloseLimit(e.target.value)} />
                  </label>
                )}
              </div>
              <div className="actions end">
                <button type="button" className="secondary" onClick={() => setCloseModal(null)}>Cancel</button>
                <button type="submit" className="danger solid" disabled={closeMut.isPending}>
                  {closeMut.isPending ? "Placing close order…" : "Confirm Close Position"}
                </button>
              </div>
            </form>
          </section>
        </ModalBackdrop>
      )}

      {/* Day-Wise Balance & Trade Breakdown Modal */}
      {selectedDay && modalDay && (
        <ModalBackdrop>
          <section ref={dayDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="day-detail-title">
            <header className="modal-head">
              <div>
                <h2 id="day-detail-title">Trading Day Breakdown · {displayDate(modalDay.date)} (IST)</h2>
                <p className="hint">
                  Opening {fmtAcct(modalDay.opening_balance_usd)} → Closing {fmtAcct(modalDay.closing_balance_usd)} · {modalDay.trade_count} trades ({modalDay.wins}W / {modalDay.losses}L)
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close day detail" onClick={() => setSelectedDay(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <dl className="kpis">
              <div>
                <dt>Opening Balance</dt>
                <dd>{fmtAcct(modalDay.opening_balance_usd)}</dd>
              </div>
              <div>
                <dt>Deposits / Withdrawals</dt>
                <dd>
                  {modalDay.deposits_usd ? fmtAcct(modalDay.deposits_usd, true) : fmtAcct(0)}
                  <small>Withdrawn: {modalDay.withdrawals_usd ? fmtAcct(-modalDay.withdrawals_usd, true) : fmtAcct(0)}</small>
                </dd>
              </div>
              <div>
                <dt>Gross Trade P&amp;L</dt>
                <dd className={toneClass(modalDay.gross_pnl_usd)}>
                  {fmtAcct(modalDay.gross_pnl_usd, true)}
                  <small>Cashflow {fmtAcct(modalDay.trading_cashflow_usd, true)} · Settle {fmtAcct(modalDay.settlements_usd, true)}</small>
                </dd>
              </div>
              <div>
                <dt>Commissions &amp; Fees</dt>
                <dd>{fmtAcct(modalDay.fees_usd)}</dd>
              </div>
              <div>
                <dt>Net Day P&amp;L</dt>
                <dd className={toneClass(modalDay.net_pnl_usd)}>
                  {fmtAcct(modalDay.net_pnl_usd, true)}
                </dd>
              </div>
              <div>
                <dt>Closing Balance</dt>
                <dd>{fmtAcct(modalDay.closing_balance_usd)}</dd>
              </div>
            </dl>

            {dayDetail.data?.intraday && dayDetail.data.intraday.samples_count > 0 && (() => {
              const idata = daySymbolIntraday.data ?? dayDetail.data.intraday!;
              const pts = selectedDaySymbol ? idata.trade_series : idata.portfolio_series;
              const dstats = selectedDaySymbol ? idata.trade_stats : idata.portfolio_stats;
              const doffset = zeroSplitOffset(pts.map((p) => p.unrealized_pnl_usd));
              return (
                <div className="modal-sep stack">
                  <div className="actions spread">
                    <div>
                      <h3>1-Minute Intraday Profit &amp; Loss ({idata.samples_count} samples)</h3>
                      <p className="hint">
                        Peak {dstats.peak_usd != null ? fmtAcct(dstats.peak_usd, true) : "—"} ({dstats.peak_time_ist ?? "—"}) · Trough {dstats.trough_usd != null ? fmtAcct(dstats.trough_usd, true) : "—"} ({dstats.trough_time_ist ?? "—"}) · {dstats.time_in_profit_pct == null ? "—" : `${dstats.time_in_profit_pct}% profitable samples`}
                      </p>
                    </div>
                    {idata.tracked_symbols.length > 0 && (
                      <CustomSelect
                        compact
                        ariaLabel="Day intraday symbol"
                        value={selectedDaySymbol}
                        onChange={setSelectedDaySymbol}
                        options={[
                          { value: "", label: "All Portfolio MTM" },
                          ...idata.tracked_symbols.map((s) => ({ value: s, label: s })),
                        ]}
                      />
                    )}
                  </div>
                  <div className="chart-frame">
                    <ResponsiveContainer width="100%" height={190}>
                      <AreaChart data={pts}>
                        <defs>
                          <linearGradient id="dayIntradaySplit" x1="0" y1="0" x2="0" y2="1">
                            <stop offset={doffset} stopColor="var(--gain)" stopOpacity={0.32} />
                            <stop offset={doffset} stopColor="var(--loss)" stopOpacity={0.30} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey={sampleTime} type="number" domain={["dataMin", "dataMax"]} ticks={pts.map(sampleTime)} tickFormatter={(stamp) => intradayClock.format(stamp)} minTickGap={20} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => fmtAcct(Number(v), true)} />
                        <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          formatter={(v: number) => [fmtAcct(v, true), selectedDaySymbol || "Portfolio MTM"]}
                          labelFormatter={(stamp) => `${intradayClock.format(stamp)} IST`}
                        />
                        <Area
                          type="monotone"
                          dataKey="unrealized_pnl_usd"
                          stroke={(pts.at(-1)?.unrealized_pnl_usd ?? 0) >= 0 ? "var(--gain)" : "var(--loss)"}
                          strokeWidth={2}
                          fill="url(#dayIntradaySplit)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })()}

            <div className="modal-sep stack">
              <div className="actions spread">
                <h3>Trades Executed on {displayDate(modalDay.date)} ({modalDay.trades.length})</h3>
                {modalDay.trades.length > 0 && (
                  <button
                    type="button"
                    className="secondary row-action"
                    onClick={() =>
                      downloadCsv(modalDay.trades as unknown as Record<string, unknown>[], `delta-trades-${modalDay.date}.csv`)
                    }
                  >
                    <Icon name="download" width="14" height="14" /> Export Day CSV
                  </button>
                )}
              </div>
              {modalDay.trades.length === 0 ? (
                <DataState title="No closed orders recorded on this day" detail="Wallet balance changed via settlement, funding, or deposit/withdrawal transfer." />
              ) : (
                <>
                <div className="scroll">
                  <table className="mobile-cards pf-trades">
                    <thead>
                      <tr>
                        <SortTh label="Time (IST)" sortKey="time" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Symbol" sortKey="symbol" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Side" sortKey="side" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Source" sortKey="source" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <th scope="col">Exit reason / trigger</th>
                        <SortTh label="Size" sortKey="size" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Fill / limit" sortKey="price" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Cashflow" sortKey="cashflow" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Gross P&L" sortKey="gross" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Fees" sortKey="fees" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Net P&L" sortKey="net" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                      </tr>
                    </thead>
                    <tbody>
                      {tradeRows(dayTradesTable.pagedRows, { inDay: true })}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={dayTradesTable.page}
                  totalPages={dayTradesTable.totalPages}
                  totalRows={dayTradesTable.totalRows}
                  pageSize={dayTradesTable.pageSize}
                  onPageChange={dayTradesTable.setPage}
                  onPageSizeChange={dayTradesTable.setPageSize}
                />
                </>
              )}
            </div>
          </section>
        </ModalBackdrop>
      )}
      {confirm.dialog}
    </div>
  );
}
