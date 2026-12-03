import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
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
  closeLivePosition,
  getActiveTrades,
  getOptionChain,
  getPortfolioDayDetail,
  getPortfolioIntraday,
  getPortfolioOverview,
  getTradeHistory,
  placeLiveOrder,
  placeLiveStraddle,
  sendActiveTradeEmail,
  type DailyLedgerRow,
  type LivePosition,
  type OptionQuote,
} from "../api/portfolioApi";
import type { UserProfile } from "../api/authApi";
import { INR_PER_USD } from "../components/forms/BacktestCurrency";
import { premiumPointsToUsd, profileThresholds } from "../components/forms/premiumThresholds";
import { ReplayCalendar } from "../components/forms/Calendar";
import { displayDate, displayDateTime } from "../components/forms/backtestDate";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import type { AiModule } from "../api/aiApi";
import { CollapsiblePanel, DataError, DataState, Notice, SectionHeading, requestError } from "../components/ui/Workspace";
import type { PortfolioTab, ReplaySeed } from "../navigation";
import { downloadCsv } from "../utils/csv";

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

function zeroSplitOffset(values: number[]): number {
  if (!values.length) return 0.5;
  const max = Math.max(...values);
  const min = Math.min(...values);
  if (max <= 0) return 0;
  if (min >= 0) return 1;
  return max / (max - min);
}

function MissingDeltaKeyCard({ onOpenKeys }: { onOpenKeys?: () => void }) {
  return (
    <section className="panel">
      <DataState
        title="Connect your Delta Exchange India API key"
        detail="Add your Delta Exchange India API key & secret in your account settings to stream live wallet balances, margin, daily ledger, 1-minute active trade tracking, and order controls."
        action={
          onOpenKeys ? (
            <button type="button" className="button" onClick={onOpenKeys}>
              <Icon name="key" width="16" height="16" /> Configure API Keys
            </button>
          ) : (
            <Link to="/profile" className="button">
              <Icon name="key" width="16" height="16" /> Configure API Keys
            </Link>
          )
        }
      />
    </section>
  );
}

export default function PortfolioPage({
  tab,
  user,
  onSeedReplay,
  onOpenKeys,
}: {
  tab: PortfolioTab;
  user?: UserProfile | null;
  onSeedReplay?: (seed: ReplaySeed) => void;
  onOpenKeys?: () => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [currency, setCurrency] = useState<DisplayCurrency>(() => user?.preferred_currency ?? "USD");
  const hasDelta = user ? user.delta_configured : true;

  // Sub-module states
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedDaySymbol, setSelectedDaySymbol] = useState("");
  const [intradayDate, setIntradayDate] = useState("");
  const [intradaySymbol, setIntradaySymbol] = useState("");
  const [histStart, setHistStart] = useState("");
  const [histEnd, setHistEnd] = useState("");
  const [histSymbol, setHistSymbol] = useState("");
  const [histSide, setHistSide] = useState("");
  const [histContractType, setHistContractType] = useState("");
  const [histTab, setHistTab] = useState<"orders" | "fills">("orders");

  const [selectedExpiry, setSelectedExpiry] = useState("");
  const [actionNotice, setActionNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [hideBalances, setHideBalances] = useState<boolean>(() => {
    try {
      return localStorage.getItem("portfolio_hide_balances") === "1";
    } catch {
      return false;
    }
  });
  function toggleHideBalances() {
    setHideBalances((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("portfolio_hide_balances", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }
  const fmtAcct = (usdAmount: number | null | undefined, signed = false) =>
    hideBalances ? "••••••" : formatMoney(usdAmount, currency, signed);

  // Close modal
  const [closeModal, setCloseModal] = useState<LivePosition | null>(null);
  const [closeSize, setCloseSize] = useState("");
  const [closeType, setCloseType] = useState<"market_order" | "limit_order">("market_order");
  const [closeLimit, setCloseLimit] = useState("");

  // Quick Order ticket (Active Trades)
  const [ticketProductId, setTicketProductId] = useState("");
  const [ticketSide, setTicketSide] = useState<"buy" | "sell">("sell");
  const [ticketType, setTicketType] = useState<"limit_order" | "market_order">("limit_order");
  const [ticketSize, setTicketSize] = useState("100");
  const [ticketLeverage, setTicketLeverage] = useState("100");
  const [ticketLimit, setTicketLimit] = useState("");
  const [ticketReduce, setTicketReduce] = useState(false);

  // Quick Straddle order modal (Option Chain)
  const [straddleModal, setStraddleModal] = useState(false);
  const [straddleSide, setStraddleSide] = useState<"sell" | "buy">("sell");
  const [straddleSize, setStraddleSize] = useState(String(user?.default_lot_size ?? 100));
  const [straddleType, setStraddleType] = useState<"market_order" | "limit_order">("market_order");

  const overview = useQuery({
    queryKey: ["portfolio-overview"],
    queryFn: getPortfolioOverview,
    enabled: hasDelta && tab === "overview",
    refetchInterval: 30_000,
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
    refetchInterval: 15_000,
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

  useEffect(() => {
    if (!selectedDay) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setSelectedDay(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedDay]);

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

  const chain = useQuery({
    queryKey: ["portfolio-option-chain", selectedExpiry],
    queryFn: () => getOptionChain(selectedExpiry || undefined),
    enabled: tab === "chain" || tab === "active",
    refetchInterval: tab === "chain" ? 5_000 : false,
    refetchIntervalInBackground: false,
  });

  function invalidatePortfolio() {
    void qc.invalidateQueries({ queryKey: ["portfolio-overview"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-active"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-intraday"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-history"] });
  }

  const placeMut = useMutation({
    mutationFn: placeLiveOrder,
    onSuccess: () => {
      setActionNotice({ kind: "success", text: "Order submitted to Delta Exchange India." });
      setTicketLimit("");
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: requestError(e, "Order submission failed.") }),
  });

  const closeMut = useMutation({
    mutationFn: closeLivePosition,
    onSuccess: () => {
      setCloseModal(null);
      setActionNotice({ kind: "success", text: "Close order placed for position." });
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: requestError(e, "Could not close position.") }),
  });

  const straddleMut = useMutation({
    mutationFn: placeLiveStraddle,
    onSuccess: () => {
      setStraddleModal(false);
      setActionNotice({ kind: "success", text: "ATM Straddle 2-leg order placed on Delta Exchange India." });
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: requestError(e, "Could not place ATM straddle.") }),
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

  const chainContractOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [];
    for (const row of chain.data?.rows ?? []) {
      if (row.call) opts.push({ value: String(row.call.product_id), label: `${row.call.symbol} (Mark ${formatMoney(row.call.mark_price, "USD")})` });
      if (row.put) opts.push({ value: String(row.put.product_id), label: `${row.put.symbol} (Mark ${formatMoney(row.put.mark_price, "USD")})` });
    }
    return opts;
  }, [chain.data]);

  function pickOptionLeg(q: OptionQuote) {
    setTicketProductId(String(q.product_id));
    setTicketLimit(q.mark_price.toFixed(2));
    setTicketType("limit_order");
    navigate("/portfolio/active");
  }

  const isRefreshing =
    (tab === "overview" && overview.isFetching) ||
    (tab === "active" && (active.isFetching || intraday.isFetching || chain.isFetching)) ||
    (tab === "history" && history.isFetching) ||
    (tab === "chain" && chain.isFetching);

  const hasSyncError =
    (tab === "overview" && overview.isError) ||
    (tab === "active" && (active.isError || intraday.isError || chain.isError)) ||
    (tab === "history" && history.isError) ||
    (tab === "chain" && chain.isError);

  function refreshActiveTab() {
    if (tab === "overview") void overview.refetch({ cancelRefetch: true });
    if (tab === "active") {
      void active.refetch({ cancelRefetch: true });
      void intraday.refetch({ cancelRefetch: true });
      void chain.refetch({ cancelRefetch: true });
    }
    if (tab === "history") void history.refetch({ cancelRefetch: true });
    if (tab === "chain") void chain.refetch({ cancelRefetch: true });
  }

  const spotDisplay =
    overview.data?.btc_spot_usd ?? active.data?.btc_spot_usd ?? chain.data?.btc_spot_usd ?? null;
  const xautSpotDisplay =
    overview.data?.xaut_spot_usd ?? active.data?.xaut_spot_usd ?? chain.data?.xaut_spot_usd ?? null;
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
  const positionsTable = useTableData(positionRows, {
    defaultSort: { key: "pnl", dir: "desc" },
    accessors: {
      symbol: (p) => p.symbol,
      side: (p) => p.side,
      size: (p) => p.abs_size,
      entry: (p) => p.entry_price,
      mark: (p) => p.mark_price,
      pnl: (p) => p.unrealized_pnl_usd,
      margin: (p) => p.margin_usd,
      executed: (p) => p.entry_time_ist ?? "",
      entry_btc: (p) => p.entry_spot_usd ?? null,
      expiry: (p) => p.minutes_to_expiry ?? null,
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

  const orderRows = history.data?.orders ?? [];
  const ordersTable = useTableData(orderRows, {
    defaultSort: { key: "time", dir: "desc" },
    accessors: {
      time: (o) => o.created_at,
      symbol: (o) => o.symbol,
      side: (o) => o.side ?? "",
      source: (o) => o.source || o.order_type,
      state: (o) => o.state,
      size: (o) => o.size,
      price: (o) => o.average_fill_price ?? o.limit_price ?? null,
      cashflow: (o) => o.cashflow_usd ?? null,
      gross: (o) => o.gross_pnl_usd ?? null,
      fees: (o) => o.fees_usd ?? null,
      net: (o) => o.net_pnl_usd ?? null,
    },
  });

  const dayTradeRows = modalDay?.trades ?? [];
  const dayTradesTable = useTableData(dayTradeRows, {
    defaultSort: { key: "time", dir: "desc" },
    accessors: {
      time: (t) => t.time_ist,
      symbol: (t) => t.symbol,
      side: (t) => t.side,
      source: (t) => t.source || t.order_type,
      size: (t) => t.size ?? null,
      price: (t) => t.fill_price,
      cashflow: (t) => t.cashflow_usd,
      gross: (t) => t.gross_pnl_usd,
      fees: (t) => t.fees_usd,
      net: (t) => t.net_pnl_usd,
    },
  });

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
  const latestPortfolioSample = intraday.data?.portfolio_series.at(-1);
  const daySummary = intraday.data?.day_summary;
  const openingBalanceUsd = daySummary?.opening_balance_usd ?? intraday.data?.portfolio_series[0]?.total_balance_usd ?? null;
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

  const slTpSummary = useMemo(() => {
    const allPos = active.data?.positions ?? [];
    const scopedPos = intradaySymbol ? allPos.filter((p) => p.symbol === intradaySymbol) : allPos;
    if (!scopedPos.length) return null;

    const orders = active.data?.open_orders ?? [];
    const scopedOrders = intradaySymbol ? orders.filter((o) => o.symbol === intradaySymbol) : orders;
    const stopOrder = scopedOrders.find((o) => o.stop_price != null && o.stop_order_type !== "take_profit_order");
    const tpOrder = scopedOrders.find(
      (o) =>
        o.stop_order_type === "take_profit_order" ||
        (o.reduce_only && o.limit_price != null && o.stop_price == null),
    );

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
      exactSlPrice: stopOrder?.stop_price ?? null,
      exactTpPrice: tpOrder?.stop_price ?? tpOrder?.limit_price ?? null,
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
        : tab === "chain"
          ? "portfolio_chain"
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
    if (tab === "chain") {
      return {
        btc_spot_usd: chain.data?.btc_spot_usd ?? spotDisplay,
        selected_expiry: chain.data?.selected_expiry ?? null,
        atm_straddle: chain.data?.atm_straddle ?? null,
        nearby_strikes: (chain.data?.rows ?? [])
          .filter((r) => chain.data?.atm_straddle ? Math.abs(r.strike - chain.data.atm_straddle.strike) <= 1500 : true)
          .slice(0, 9),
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

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Portfolio &amp; Live Delta Trading</h1>
          <p className="hint">
            Reconciled day-wise balance ledger, 1-minute active trade P&amp;L tracking, fills, and BTC options chain via Delta Exchange India.
          </p>
        </div>
        <div className="portfolio-controls-row">
          <nav className="mode-tabs" aria-label="Portfolio sub-modules">
            <Link to="/portfolio" className={tab === "overview" ? "tab-pill is-active" : "tab-pill"}>
              <Icon name="portfolio" width="14" height="14" /> Overview
            </Link>
            <Link to="/portfolio/active" className={tab === "active" ? "tab-pill is-active" : "tab-pill"}>
              <Icon name="activity" width="14" height="14" /> Live Positions
            </Link>
            <Link to="/portfolio/history" className={tab === "history" ? "tab-pill is-active" : "tab-pill"}>
              <Icon name="history" width="14" height="14" /> Trade History
            </Link>
            <Link to="/portfolio/chain" className={tab === "chain" ? "tab-pill is-active" : "tab-pill"}>
              Option Chain
            </Link>
          </nav>
          <div className="portfolio-toolbar">
            {spotDisplay != null && (
              <span className="pill spot-pill">BTC {formatMoney(spotDisplay, "USD")}</span>
            )}
            {xautSpotDisplay != null && (
              <span className="pill spot-pill">XAUT {formatMoney(xautSpotDisplay, "USD")}</span>
            )}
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
              className="secondary pill-btn"
              onClick={toggleHideBalances}
              aria-label={hideBalances ? "Show balances and P&L" : "Hide balances and P&L"}
              title={hideBalances ? "Show balances & P&L" : "Hide balances & P&L"}
            >
              <Icon name={hideBalances ? "eyeOff" : "eye"} width="14" height="14" />
            </button>
            <button
              type="button"
              className="secondary pill-btn"
              onClick={refreshActiveTab}
              title={hasSyncError ? "Sync error — click to retry" : isRefreshing ? "Syncing live data…" : "Live data synced — click to refresh"}
            >
              <span
                aria-hidden="true"
                style={{
                  width: "8px",
                  height: "8px",
                  borderRadius: "999px",
                  background: hasSyncError ? "var(--loss)" : "var(--gain)",
                  boxShadow: isRefreshing && !hasSyncError ? "0 0 0 3px var(--gain-soft)" : "none",
                  display: "inline-block",
                  flexShrink: 0,
                }}
              />
              <Icon name="refresh" width="14" height="14" /> Refresh
            </button>
            <AiAdvisorControl module={aiModule} getContext={getAiContext} onOpenKeys={onOpenKeys} />
          </div>
        </div>
      </div>

      {actionNotice && <Notice kind={actionNotice.kind}>{actionNotice.text}</Notice>}

      {/* SUB-MODULE 1: OVERVIEW & PORTFOLIO GRAPHS */}
      {tab === "overview" && (
        !hasDelta ? (
          <MissingDeltaKeyCard onOpenKeys={onOpenKeys} />
        ) : overview.isPending ? (
          <DataState kind="loading" title="Loading Delta Exchange portfolio & ledger reconciliation…" />
        ) : overview.isError ? (
          <DataError error={overview.error} retry={() => void overview.refetch()} title="Could not load Delta portfolio" />
        ) : overview.data && (
          <div className="stack">
            <section className="panel">
              <SectionHeading
                title="Account &amp; Reconciled Ledger Summary"
                description={`Wallet ledger + ${overview.data.summary.orders_sampled} synced orders (${overview.data.summary.fills_sampled} recent fills). Click any day below for full trade breakdown.`}
              />
              <dl className="kpis">
                <div>
                  <dt>Total Balance</dt>
                  <dd>
                    {fmtAcct(overview.data.summary.total_balance_usd)}
                    <small>
                      Avail {fmtAcct(overview.data.summary.available_balance_usd)} · Deposits {fmtAcct(overview.data.summary.total_deposits_usd)}
                      {overview.data.summary.total_withdrawals_usd > 0
                        ? ` · Withdrawn ${fmtAcct(overview.data.summary.total_withdrawals_usd)}`
                        : " · No withdrawals"}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Blocked Margin</dt>
                  <dd>
                    {fmtAcct(overview.data.summary.blocked_margin_usd)}
                    <small>{overview.data.summary.margin_utilization_pct}% utilization</small>
                  </dd>
                </div>
                <div>
                  <dt>Unrealized P&amp;L</dt>
                  <dd className={toneClass(overview.data.summary.unrealized_pnl_usd)}>
                    {fmtAcct(overview.data.summary.unrealized_pnl_usd, true)}
                    <small>{overview.data.summary.open_positions_count} open · {overview.data.summary.open_orders_count} working</small>
                  </dd>
                </div>
                <div>
                  <dt>Net Trading P&amp;L</dt>
                  <dd className={toneClass(overview.data.summary.net_realized_pnl_usd)}>
                    {fmtAcct(overview.data.summary.net_realized_pnl_usd, true)}
                    <small>
                      Gross {fmtAcct(overview.data.summary.realized_pnl_usd, true)} − Fees {fmtAcct(overview.data.summary.total_fees_usd)}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Orders Accuracy</dt>
                  <dd>
                    {overview.data.summary.win_rate_pct != null ? `${overview.data.summary.win_rate_pct}%` : "—"}
                    <small>
                      Orders Gross {fmtAcct(overview.data.summary.orders_realized_gross_usd, true)} · PF {overview.data.summary.profit_factor ?? "—"}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Net Portfolio Greeks</dt>
                  <dd>
                    Δ {overview.data.net_greeks.delta.toFixed(4)}
                    <small>Θ {overview.data.net_greeks.theta.toFixed(2)} · ν {overview.data.net_greeks.vega.toFixed(2)}</small>
                  </dd>
                </div>
              </dl>
            </section>

            {overview.data.charts.equity_curve.length > 0 ? (
              <>
                <section className="panel">
                  <div className="monthly-head">
                    <h3>Day-Wise Closing Account Balance ({currency})</h3>
                    <span className="hint">End-of-day IST wallet balance</span>
                  </div>
                  <div className="chart-frame" aria-label="Closing balance curve">
                    <ResponsiveContainer width="100%" height={250}>
                      <AreaChart data={overview.data.charts.balance_curve}>
                        <defs>
                          <linearGradient id="portBalGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => fmtAcct(Number(v))} />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [fmtAcct(v), "Closing Balance"]}
                        />
                        <Area type="monotone" dataKey="closing_balance_usd" stroke="#3b82f6" strokeWidth={2} fill="url(#portBalGrad)" isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="panel">
                  <div className="monthly-head">
                    <h3>Daily Realized Net P&amp;L ({currency})</h3>
                    <span className="hint">Click a bar to inspect that day&apos;s trades</span>
                  </div>
                  <div className="chart-frame" aria-label="Daily realized P&L bar chart">
                    <ResponsiveContainer width="100%" height={250}>
                      <BarChart
                        data={overview.data.charts.daily_pnl}
                        onClick={(state) => {
                          const d = (state as { activeLabel?: string })?.activeLabel;
                          if (d) setSelectedDay(d);
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => fmtAcct(Number(v))} />
                        <ReferenceLine y={0} stroke="var(--border-control)" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [fmtAcct(v, true), "Daily Net P&L"]}
                        />
                        <Bar dataKey="net_pnl_usd" radius={[4, 4, 0, 0]} cursor="pointer" isAnimationActive={false}>
                          {overview.data.charts.daily_pnl.map((entry) => (
                            <Cell key={entry.date} fill={entry.net_pnl_usd >= 0 ? "#10b981" : "#ef4444"} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              </>
            ) : (
              <section className="panel">
                <DataState title="No ledger activity synced yet" detail="Once deposits or trades occur on Delta Exchange, your daily balance and P&L curves appear automatically." />
              </section>
            )}

            <CollapsiblePanel
              title={`Day-Wise Account Balance & Trading Ledger (${overview.data.daily_ledger.length} days)`}
              description="Daily opening/closing wallet balances reconciled with deposits, settlements, order P&L, and fees. Click any date to inspect that day's trades and 1-minute equity timeline."
              defaultOpen={false}
            >
              {overview.data.daily_ledger.length === 0 ? (
                <DataState title="No daily records yet" />
              ) : (
                <>
                <div className="scroll compact">
                  <table>
                    <thead>
                      <tr>
                        <SortTh label="Date (IST)" sortKey="date" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} />
                        <SortTh label="Opening Bal" sortKey="opening" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Deposits" sortKey="deposits" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Withdrawals" sortKey="withdrawals" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Gross Trade P&L" sortKey="gross" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Fees" sortKey="fees" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Net P&L" sortKey="net" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Closing Bal" sortKey="closing" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <SortTh label="Trades (W/L)" sortKey="trades" sort={ledgerTable.sort} onSort={ledgerTable.toggleSort} num />
                        <th />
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
                          <td><strong>{displayDate(d.date)}</strong></td>
                          <td className="num">{fmtAcct(d.opening_balance_usd)}</td>
                          <td className="num">{d.deposits_usd ? fmtAcct(d.deposits_usd, true) : "—"}</td>
                          <td className="num loss">{d.withdrawals_usd ? fmtAcct(-d.withdrawals_usd, true) : "—"}</td>
                          <td className={["num", toneClass(d.gross_pnl_usd)].join(" ")}>{fmtAcct(d.gross_pnl_usd, true)}</td>
                          <td className="num">{fmtAcct(d.fees_usd)}</td>
                          <td className={["num", toneClass(d.net_pnl_usd)].join(" ")}>
                            <strong>{fmtAcct(d.net_pnl_usd, true)}</strong>
                          </td>
                          <td className="num"><strong>{fmtAcct(d.closing_balance_usd)}</strong></td>
                          <td className="num">{d.trade_count} ({d.wins}W/{d.losses}L)</td>
                          <td className="num">
                            <button
                              type="button"
                              className="secondary row-action"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDay(d.date);
                              }}
                            >
                              Day Trades →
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
            </CollapsiblePanel>

            <section className="panel">
              <SectionHeading
                title="Wallet Balances &amp; Contract Breakdown"
                description="Current Delta wallet assets and cumulative performance by contract type."
              />
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Asset / Contract Type</th>
                      <th className="num">Balance / Trades</th>
                      <th className="num">Available / Gross</th>
                      <th className="num">Blocked / Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.data.balances.map((b) => (
                      <tr key={b.asset_symbol}>
                        <td><strong>{b.asset_symbol} Wallet</strong></td>
                        <td className="num">{fmtAcct(b.balance)}</td>
                        <td className="num">{fmtAcct(b.available_balance)}</td>
                        <td className="num">{fmtAcct(b.order_margin + b.position_margin)}</td>
                      </tr>
                    ))}
                    {overview.data.charts.by_contract_type.map((c) => (
                      <tr key={c.contract_type}>
                        <td>{c.contract_type.replaceAll("_", " ")}</td>
                        <td className="num">{c.trades ?? c.fills ?? 0} trades</td>
                        <td className={["num", toneClass(c.gross_pnl_usd)].join(" ")}>{fmtAcct(c.gross_pnl_usd, true)}</td>
                        <td className={["num", toneClass(c.net_pnl_usd)].join(" ")}>{fmtAcct(c.net_pnl_usd, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )
      )}

      {/* SUB-MODULE 2: ACTIVE TRADES, 1M TRACKER & QUICK EXECUTION */}
      {tab === "active" && (
        !hasDelta ? (
          <MissingDeltaKeyCard onOpenKeys={onOpenKeys} />
        ) : active.isPending ? (
          <DataState kind="loading" title="Fetching live Delta Exchange positions & 1m intraday tracker…" />
        ) : active.isError ? (
          <DataError error={active.error} retry={() => void active.refetch()} title="Could not load active trades" />
        ) : active.data && (
          <div className="stack">
            <section className="panel">
              <SectionHeading
                title={`Active Positions (${active.data.positions.length})`}
                description="Click any open trade row (or 1m Graph) to inspect its dedicated minute-by-minute profit & loss curve."
                action={
                  <div className="actions" style={{ gap: "var(--s2)", alignItems: "center" }}>
                    {active.data.positions.length > 0 && (
                      <button
                        type="button"
                        className="secondary pill-btn"
                        disabled={sendAiEmailMut.isPending}
                        onClick={() => sendAiEmailMut.mutate()}
                        title="Send latest AI trade prediction, P&L behavior & TP/SL email"
                      >
                        <Icon name="info" width="14" height="14" />{" "}
                        {sendAiEmailMut.isPending ? "Sending AI Email…" : "Send AI Email"}
                      </button>
                    )}
                    {portfolioUnrealizedPnl != null && (
                      <span className={`pill ${portfolioUnrealizedPnl > 0 ? "pill-gain" : portfolioUnrealizedPnl < 0 ? "pill-loss" : ""}`}>
                        Current P&amp;L: {fmtAcct(portfolioUnrealizedPnl, true)}
                      </span>
                    )}
                  </div>
                }
              />
              {active.data.positions.length === 0 ? (
                <DataState title="No open positions" detail="Active positions appear here with real-time unrealized P&L and Greeks once trades are open." />
              ) : (
                <>
                <div className="scroll">
                  <table className="mobile-cards">
                    <thead>
                      <tr>
                        <SortTh label="Symbol" sortKey="symbol" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                        <SortTh label="Side" sortKey="side" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                        <SortTh label="Size" sortKey="size" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                        <SortTh label="Entry" sortKey="entry" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                        <SortTh label="Mark" sortKey="mark" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                        <SortTh label="Unrealized P&L" sortKey="pnl" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                        <SortTh label="Margin" sortKey="margin" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                        <SortTh label="Executed (IST)" sortKey="executed" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                        <SortTh label="Entry BTC" sortKey="entry_btc" sort={positionsTable.sort} onSort={positionsTable.toggleSort} num />
                        <SortTh label="Expiry Left" sortKey="expiry" sort={positionsTable.sort} onSort={positionsTable.toggleSort} />
                        <th>Greeks (Δ / Θ / ν)</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {positionsTable.pagedRows.map((pos) => (
                        <tr
                          key={pos.symbol}
                          className={intradaySymbol === pos.symbol ? "clickable-row is-selected-row" : "clickable-row"}
                          onClick={() => setIntradaySymbol(pos.symbol)}
                        >
                          <td data-label="Symbol" className="mobile-span-2"><strong>{pos.symbol}</strong></td>
                          <td data-label="Side"><span className={pos.side === "short" ? "pill pill-loss" : "pill pill-gain"}>{pos.side.toUpperCase()}</span></td>
                          <td data-label="Size" className="num">{pos.abs_size}</td>
                          <td data-label="Entry" className="num">{formatMoney(pos.entry_price, currency)}</td>
                          <td data-label="Mark" className="num">{formatMoney(pos.mark_price, currency)}</td>
                          <td data-label="Unrealized P&L" className={["num", toneClass(pos.unrealized_pnl_usd)].join(" ")}>
                            {fmtAcct(pos.unrealized_pnl_usd, true)}
                          </td>
                          <td data-label="Margin" className="num">{fmtAcct(pos.margin_usd)}</td>
                          <td data-label="Executed (IST)" className="mono">{pos.entry_time_ist || "—"}</td>
                          <td data-label="Entry BTC" className="num mono">
                            {pos.entry_spot_usd != null ? `$${pos.entry_spot_usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                          </td>
                          <td data-label="Expiry Left">{pos.expiry_remaining || expiryCountdown(pos.minutes_to_expiry)}</td>
                          <td data-label="Greeks" className="mobile-span-2">
                            {pos.greeks
                              ? `${pos.greeks.delta.toFixed(3)} / ${pos.greeks.theta.toFixed(1)} / ${pos.greeks.vega.toFixed(1)}`
                              : "—"}
                          </td>
                          <td className="actions-cell">
                            <div className="actions">
                              <button
                                type="button"
                                className="secondary row-action"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIntradaySymbol(pos.symbol);
                                }}
                              >
                                1m Graph
                              </button>
                              <button
                                type="button"
                                className="danger row-action"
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
                      ))}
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
            </section>

            <section className="panel">
              <SectionHeading
                title={intradaySymbol ? `Intraday P&L Timeline · ${intradaySymbol}` : "Current Day Portfolio Balance"}
                description={
                  intradaySymbol
                    ? `Minute-by-minute open MTM progress (${activeSeriesRaw.length} samples on ${intraday.data?.date ? displayDate(intraday.data.date) : "today"}).`
                    : `Current day portfolio balance with active-trade dots (${activeSeriesRaw.length} samples on ${intraday.data?.date ? displayDate(intraday.data.date) : "today"}).`
                }
                action={
                  <div className="actions">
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
                  </div>
                }
              />

              <dl className="kpis">
                <div>
                  <dt>{intradaySymbol ? "Unrealized P&L" : "Day Net P&L (incl. Fees)"}</dt>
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
                  <dt>{intradaySymbol ? "Highest Unrealized P&L" : "Highest Day P&L"}</dt>
                  <dd className={toneClass(activeStats?.peak_usd)}>
                    {activeStats?.peak_usd != null ? fmtAcct(activeStats.peak_usd, true) : "—"}
                    <small>{activeStats?.peak_time_ist ? `at ${activeStats.peak_time_ist} IST` : "Awaiting samples"}</small>
                  </dd>
                </div>
                <div>
                  <dt>{intradaySymbol ? "Lowest Unrealized P&L" : "Lowest Day P&L"}</dt>
                  <dd className={toneClass(activeStats?.trough_usd)}>
                    {activeStats?.trough_usd != null ? fmtAcct(activeStats.trough_usd, true) : "—"}
                    <small>{activeStats?.trough_time_ist ? `at ${activeStats.trough_time_ist} IST` : "Awaiting samples"}</small>
                  </dd>
                </div>
                <div>
                  <dt>{slTpSummary?.exactSlPrice != null ? "Stop Loss (Order)" : "Approx Stop Loss"}</dt>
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
                  <dt>{slTpSummary?.exactTpPrice != null ? "Take Profit (Order)" : "Approx Take Profit"}</dt>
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
                          <stop offset={activeIntradayOffset} stopColor="#10b981" stopOpacity={0.34} />
                          <stop offset={activeIntradayOffset} stopColor="#ef4444" stopOpacity={0.32} />
                        </linearGradient>
                        <linearGradient id="balanceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#0284c7" stopOpacity={0.22} />
                          <stop offset="100%" stopColor="#0284c7" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                      {!intradaySymbol && activeTradeSpans.map((sp, i) => (
                        <ReferenceArea
                          key={i}
                          x1={sp.start}
                          x2={sp.end}
                          fill="#10b981"
                          fillOpacity={0.13}
                          strokeOpacity={0}
                        />
                      ))}
                      <XAxis dataKey={sampleTime} type="number" domain={["dataMin", "dataMax"]} ticks={activeSeriesRaw.map(sampleTime)} tickFormatter={(stamp) => intradayClock.format(stamp)} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                      <YAxis
                        domain={intradaySymbol ? ["auto", "auto"] : [(min: number) => Math.floor(min - 1), (max: number) => Math.ceil(max + 1)]}
                        tick={{ fontSize: 11, fill: "var(--muted)" }}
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
                            <div style={{ background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", borderRadius: "6px", padding: "8px 10px", fontSize: "12px", maxWidth: "280px" }}>
                              <div style={{ fontWeight: 700, marginBottom: "4px" }}>{pt.time_ist} IST</div>
                              {!intradaySymbol && pt.equity_usd != null ? (
                                <>
                                  <div>
                                    Portfolio Balance: <strong>{fmtAcct(pt.equity_usd)}</strong>
                                  </div>
                                  <div style={{ marginTop: "2px" }}>
                                    Day Net P&amp;L (incl. Fees):{" "}
                                    <strong className={toneClass(ptDayPnl)}>
                                      {fmtAcct(ptDayPnl, true)}
                                    </strong>
                                  </div>
                                  <div style={{ color: "var(--muted)", marginTop: "2px" }}>
                                    Realized {fmtAcct(ptRealized, true)} · Fees {fmtAcct(ptFees)} · Open {fmtAcct(pt.unrealized_pnl_usd, true)}
                                  </div>
                                </>
                              ) : (
                                <div>
                                  {intradaySymbol ? `${intradaySymbol}: ` : "Day Progress: "}
                                  <strong className={toneClass(pt.unrealized_pnl_usd)}>{fmtAcct(pt.unrealized_pnl_usd, true)}</strong>
                                </div>
                              )}
                              {!intradaySymbol && (
                                <div style={{ color: "var(--muted)", marginTop: "4px", borderTop: "1px solid var(--border)", paddingTop: "4px" }}>
                                  {pt.active_trades?.length
                                    ? <>Active: {pt.active_trades.join(", ")}</>
                                    : "Active: Flat (no open trades)"}
                                </div>
                              )}
                            </div>
                          );
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey={seriesMetricKey}
                        stroke={!intradaySymbol ? "#0284c7" : (pointValue(activeSeriesRaw.at(-1)) >= 0 ? "#10b981" : "#ef4444")}
                        strokeWidth={2.2}
                        fill={!intradaySymbol ? "url(#balanceFill)" : "url(#intradaySplit)"}
                        dot={(props: { cx?: number; cy?: number; index?: number }) => {
                          const { cx, cy, index } = props;
                          if (cx == null || cy == null || index == null || intradaySymbol) return <g key={index} />;
                          if (spanBoundarySet.entries.has(index)) {
                            return <circle key={index} cx={cx} cy={cy} r={4.5} fill="#10b981" stroke="var(--surface)" strokeWidth={1.75} />;
                          }
                          if (spanBoundarySet.exits.has(index)) {
                            return <circle key={index} cx={cx} cy={cy} r={4.5} fill="#f59e0b" stroke="var(--surface)" strokeWidth={1.75} />;
                          }
                          return <g key={index} />;
                        }}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <DataState
                  title="No active position timeline yet"
                  detail="When trades are open, intraday mark-to-market points accumulate automatically every minute."
                />
              )}
            </section>

            <section className="panel">
              <SectionHeading
                title="Place Live Order Ticket"
                description="Submit an order directly to Delta Exchange India using your saved API key."
              />
              <form
                className="form"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  const pid = Number(ticketProductId);
                  if (!pid) {
                    setActionNotice({ kind: "error", text: "Select an active BTC option or enter a numeric product ID." });
                    return;
                  }
                  placeMut.mutate({
                    product_id: pid,
                    side: ticketSide,
                    size: Number(ticketSize),
                    order_type: ticketType,
                    limit_price: ticketType === "limit_order" ? ticketLimit : undefined,
                    reduce_only: ticketReduce,
                    leverage: Number(ticketLeverage) || undefined,
                  });
                }}
              >
                <div className="fields">
                  <label>
                    BTC Option Contract
                    <CustomSelect
                      ariaLabel="Select BTC contract"
                      value={ticketProductId}
                      options={chainContractOptions}
                      placeholder="Select from live chain…"
                      onChange={setTicketProductId}
                    />
                  </label>
                  <label>
                    Or Product ID
                    <input type="number" min="1" value={ticketProductId} onChange={(e) => setTicketProductId(e.target.value)} placeholder="e.g. 162083" />
                  </label>
                  <label>
                    Side
                    <CustomSelect
                      ariaLabel="Order side"
                      value={ticketSide}
                      onChange={(v) => setTicketSide(v as "buy" | "sell")}
                      options={[
                        { value: "sell", label: "Sell (Short)" },
                        { value: "buy", label: "Buy (Long)" },
                      ]}
                    />
                  </label>
                  <label>
                    Order Type
                    <CustomSelect
                      ariaLabel="Order type"
                      value={ticketType}
                      onChange={(v) => setTicketType(v as "limit_order" | "market_order")}
                      options={[
                        { value: "limit_order", label: "Limit Order" },
                        { value: "market_order", label: "Market Order" },
                      ]}
                    />
                  </label>
                  <label>
                    Size (Contracts)
                    <input type="number" min="1" required value={ticketSize} onChange={(e) => setTicketSize(e.target.value)} />
                  </label>
                  <label>
                    Leverage (1x–200x)
                    <input type="number" min="1" max="200" value={ticketLeverage} onChange={(e) => setTicketLeverage(e.target.value)} />
                  </label>
                  {ticketType === "limit_order" && (
                    <label>
                      Limit Price (USD)
                      <input type="number" min="0.01" step="0.01" required value={ticketLimit} onChange={(e) => setTicketLimit(e.target.value)} />
                    </label>
                  )}
                </div>
                <div className="actions spread">
                  <label className="check">
                    <input type="checkbox" checked={ticketReduce} onChange={(e) => setTicketReduce(e.target.checked)} />
                    Reduce-only
                  </label>
                  <button type="submit" disabled={placeMut.isPending}>
                    {placeMut.isPending ? "Submitting…" : "Submit Live Order"}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )
      )}

      {/* SUB-MODULE 3: TRADE HISTORY & FILLS LEDGER */}
      {tab === "history" && (
        !hasDelta ? (
          <MissingDeltaKeyCard onOpenKeys={onOpenKeys} />
        ) : (
          <div className="stack">
            <section className="panel">
              <SectionHeading
                title="Trade &amp; Order History"
                description="Filter executed fills & closed orders synced from Delta Exchange India and export to CSV."
                action={
                  history.data && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        downloadCsv(
                          (histTab === "fills" ? history.data.fills : history.data.orders) as unknown as Record<string, unknown>[],
                          `delta-${histTab}-history.csv`,
                        )
                      }
                    >
                      <Icon name="download" width="15" height="15" /> Export CSV
                    </button>
                  )
                }
              />
              <div className="filter-bar">
                <div className="filter-cal">
                  <ReplayCalendar
                    valueStart={histStart}
                    valueEnd={histEnd}
                    onRangeChange={(s, e) => { setHistStart(s); setHistEnd(e); }}
                  />
                </div>
                <label>
                  Symbol contains
                  <input type="text" value={histSymbol} onChange={(e) => setHistSymbol(e.target.value)} placeholder="C-BTC-..." />
                </label>
                <label>
                  Side
                  <CustomSelect
                    ariaLabel="Filter history by side"
                    value={histSide}
                    onChange={setHistSide}
                    options={[
                      { value: "", label: "All sides" },
                      { value: "sell", label: "Sell" },
                      { value: "buy", label: "Buy" },
                    ]}
                  />
                </label>
                <label>
                  Contract type
                  <CustomSelect
                    ariaLabel="Filter by contract type"
                    value={histContractType}
                    onChange={setHistContractType}
                    options={[
                      { value: "", label: "All contract types" },
                      { value: "call_options", label: "Call Options" },
                      { value: "put_options", label: "Put Options" },
                      { value: "perpetual_futures", label: "Perpetual Futures" },
                    ]}
                  />
                </label>
                {(histStart || histEnd || histSymbol || histSide || histContractType) && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => { setHistStart(""); setHistEnd(""); setHistSymbol(""); setHistSide(""); setHistContractType(""); }}
                  >
                    Clear
                  </button>
                )}
              </div>

              {history.isPending ? (
                <DataState kind="loading" title="Loading Delta Exchange trade history…" />
              ) : history.isError ? (
                <DataError error={history.error} retry={() => void history.refetch()} title="Could not load trade history" />
              ) : history.data && (
                <div className="stack">
                  <dl className="kpis">
                    <div>
                      <dt>Executed Fills</dt>
                      <dd>{history.data.summary.fills_count}<small>{history.data.summary.orders_count} orders synced</small></dd>
                    </div>
                    <div>
                      <dt>Realized P&amp;L</dt>
                      <dd className={toneClass(history.data.summary.realized_pnl_usd)}>
                        {fmtAcct(history.data.summary.realized_pnl_usd, true)}
                      </dd>
                    </div>
                    <div>
                      <dt>Total Fees</dt>
                      <dd>{fmtAcct(history.data.summary.total_fees_usd)}</dd>
                    </div>
                    <div>
                      <dt>Net P&amp;L</dt>
                      <dd className={toneClass(history.data.summary.net_pnl_usd)}>
                        {fmtAcct(history.data.summary.net_pnl_usd, true)}
                        <small>{history.data.summary.wins}W / {history.data.summary.losses}L</small>
                      </dd>
                    </div>
                  </dl>

                  <div className="actions">
                    <div className="mode-tabs">
                      <button type="button" className={histTab === "orders" ? "tab-pill is-active" : "tab-pill"} onClick={() => setHistTab("orders")}>
                        Trades &amp; Orders ({history.data.orders.length})
                      </button>
                      <button type="button" className={histTab === "fills" ? "tab-pill is-active" : "tab-pill"} onClick={() => setHistTab("fills")}>
                        Execution Fills ({history.data.fills.length})
                      </button>
                    </div>
                  </div>

                  {histTab === "fills" ? (
                    <>
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <SortTh label="Time (IST)" sortKey="time" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                            <SortTh label="Symbol" sortKey="symbol" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                            <SortTh label="Side" sortKey="side" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                            <SortTh label="Size" sortKey="size" sort={fillsTable.sort} onSort={fillsTable.toggleSort} num />
                            <SortTh label="Price" sortKey="price" sort={fillsTable.sort} onSort={fillsTable.toggleSort} num />
                            <SortTh label="Role" sortKey="role" sort={fillsTable.sort} onSort={fillsTable.toggleSort} />
                            <SortTh label="Commission Fee" sortKey="fee" sort={fillsTable.sort} onSort={fillsTable.toggleSort} num />
                          </tr>
                        </thead>
                        <tbody>
                          {fillsTable.pagedRows.map((f) => (
                            <tr key={f.id}>
                              <td>{displayDateTime(f.created_at)}</td>
                              <td><strong>{f.symbol}</strong></td>
                              <td><span className={f.side === "sell" ? "loss" : "gain"}>{f.side.toUpperCase()}</span></td>
                              <td className="num">{f.size}</td>
                              <td className="num">{formatMoney(f.price, currency)}</td>
                              <td>{f.role || f.fill_type || "—"}</td>
                              <td className="num">{fmtAcct(f.fee_usd)}</td>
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
                      <table>
                        <thead>
                          <tr>
                            <SortTh label="Time (IST)" sortKey="time" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                            <SortTh label="Symbol" sortKey="symbol" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                            <SortTh label="Side" sortKey="side" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                            <SortTh label="Source" sortKey="source" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                            <SortTh label="State" sortKey="state" sort={ordersTable.sort} onSort={ordersTable.toggleSort} />
                            <SortTh label="Size" sortKey="size" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                            <SortTh label="Fill / Limit" sortKey="price" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                            <SortTh label="Cashflow" sortKey="cashflow" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                            <SortTh label="Gross P&L" sortKey="gross" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                            <SortTh label="Fees" sortKey="fees" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                            <SortTh label="Net P&L" sortKey="net" sort={ordersTable.sort} onSort={ordersTable.toggleSort} num />
                          </tr>
                        </thead>
                        <tbody>
                          {ordersTable.pagedRows.map((o) => (
                            <tr key={o.id}>
                              <td>{displayDateTime(o.created_at)}</td>
                              <td><strong>{o.symbol}</strong></td>
                              <td><span className={o.side === "sell" ? "loss" : "gain"}>{o.side?.toUpperCase()}</span></td>
                              <td>{o.source || o.order_type}</td>
                              <td><span className="pill">{o.state}</span></td>
                              <td className="num">{o.size}</td>
                              <td className="num">
                                {o.average_fill_price != null ? formatMoney(o.average_fill_price, currency) : o.limit_price != null ? formatMoney(o.limit_price, currency) : "—"}
                              </td>
                              <td className={["num", toneClass(o.cashflow_usd)].join(" ")}>
                                {o.cashflow_usd != null ? fmtAcct(o.cashflow_usd, true) : "—"}
                              </td>
                              <td className={["num", toneClass(o.gross_pnl_usd)].join(" ")}>
                                {o.gross_pnl_usd != null ? fmtAcct(o.gross_pnl_usd, true) : "—"}
                              </td>
                              <td className="num">{o.fees_usd != null ? fmtAcct(o.fees_usd) : "—"}</td>
                              <td className={["num", toneClass(o.net_pnl_usd)].join(" ")}>
                                <strong>{o.net_pnl_usd != null ? fmtAcct(o.net_pnl_usd, true) : "—"}</strong>
                              </td>
                            </tr>
                          ))}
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
                  )}
                </div>
              )}
            </section>
          </div>
        )
      )}

      {/* SUB-MODULE 4: LIVE OPTION CHAIN & ATM STRADDLE */}
      {tab === "chain" && (
        chain.isPending ? (
          <DataState kind="loading" title="Loading live Delta India BTC option chain…" />
        ) : chain.isError ? (
          <DataError error={chain.error} retry={() => void chain.refetch()} title="Could not load option chain" />
        ) : chain.data && (
          <div className="stack">
            {chain.data.atm_straddle && (
              <section className="panel">
                <SectionHeading
                  title={`Live ATM Straddle · Strike ${chain.data.atm_straddle.strike.toLocaleString()}`}
                  description={`Expiry ${chain.data.selected_expiry ? displayDate(chain.data.selected_expiry) : "—"} · Real-time combined CE+PE pricing and Greeks around BTC spot ${formatMoney(chain.data.btc_spot_usd, "USD")}.`}
                  action={
                    <div className="actions">
                      {onSeedReplay && (
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            const today = new Date().toISOString().slice(0, 10);
                            onSeedReplay({
                              start_date: "2025-01-01",
                              end_date: today,
                              entry_time: "21:30",
                              exit_time: "",
                              lot_size: user?.default_lot_size ?? 100,
                              initial_capital_usd: user?.default_capital_usd ?? "100",
                              ...profileThresholds(user),
                            });
                            navigate("/backtesting");
                          }}
                        >
                          Backtest ATM Straddle →
                        </button>
                      )}
                      {hasDelta && (
                        <button type="button" onClick={() => setStraddleModal(true)}>
                          Execute Live Straddle
                        </button>
                      )}
                    </div>
                  }
                />
                <dl className="kpis">
                  <div>
                    <dt>Combined Mark</dt>
                    <dd>{formatMoney(chain.data.atm_straddle.combined_mark_usd, currency)}<small>Bid {formatMoney(chain.data.atm_straddle.combined_bid_usd, currency)} / Ask {formatMoney(chain.data.atm_straddle.combined_ask_usd, currency)}</small></dd>
                  </div>
                  <div>
                    <dt>Call ({chain.data.atm_straddle.call.symbol})</dt>
                    <dd>{formatMoney(chain.data.atm_straddle.call.mark_price, currency)}<small>IV {chain.data.atm_straddle.call.mark_iv ?? "—"}% · Δ {chain.data.atm_straddle.call.delta ?? "—"}</small></dd>
                  </div>
                  <div>
                    <dt>Put ({chain.data.atm_straddle.put.symbol})</dt>
                    <dd>{formatMoney(chain.data.atm_straddle.put.mark_price, currency)}<small>IV {chain.data.atm_straddle.put.mark_iv ?? "—"}% · Δ {chain.data.atm_straddle.put.delta ?? "—"}</small></dd>
                  </div>
                  <div>
                    <dt>Straddle Greeks</dt>
                    <dd>Θ {chain.data.atm_straddle.combined_theta}<small>Δ {chain.data.atm_straddle.net_delta} · ν {chain.data.atm_straddle.combined_vega}</small></dd>
                  </div>
                </dl>
              </section>
            )}

            <section className="panel">
              <SectionHeading
                title="BTC Options Chain"
                description="Click any Bid/Mark price to prefill the live order ticket. Shaded cells indicate In-The-Money (ITM) strikes."
                action={
                  <div className="actions">
                    <span className="status-pill is-ok">
                      {chain.isFetching ? "Refreshing…" : "Live · 5s poll"}
                    </span>
                    <div className="chain-expiry-picker">
                      <CustomSelect
                        compact
                        ariaLabel="Select option expiry"
                        value={chain.data.selected_expiry || ""}
                        onChange={setSelectedExpiry}
                        options={chain.data.expiries.map((exp) => ({ value: exp, label: displayDate(exp) }))}
                      />
                    </div>
                  </div>
                }
              />
              <div className="scroll">
                <table className="chain-table">
                  <thead>
                    <tr>
                      <th className="num">CE OI</th>
                      <th className="num">CE IV%</th>
                      <th className="num">CE Δ</th>
                      <th className="num">CE Bid / Ask</th>
                      <th className="num">CE Mark</th>
                      <th className="chain-strike-col">Strike</th>
                      <th className="num">PE Mark</th>
                      <th className="num">PE Bid / Ask</th>
                      <th className="num">PE Δ</th>
                      <th className="num">PE IV%</th>
                      <th className="num">PE OI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chain.data.rows.map((r) => {
                      const spot = chain.data?.btc_spot_usd ?? 0;
                      const callItm = spot > 0 && r.strike < spot ? "chain-itm-call" : "";
                      const putItm = spot > 0 && r.strike > spot ? "chain-itm-put" : "";
                      return (
                      <tr key={r.strike} className={r.is_atm ? "chain-atm-row" : undefined}>
                        <td className={`num ${callItm}`}>{r.call?.oi_contracts ?? "—"}</td>
                        <td className={`num ${callItm}`}>{r.call?.mark_iv != null ? `${r.call.mark_iv}%` : "—"}</td>
                        <td className={`num ${callItm}`}>{r.call?.delta ?? "—"}</td>
                        <td className={`num ${callItm}`}>{r.call ? `${r.call.best_bid != null ? formatMoney(r.call.best_bid, currency) : "—"} / ${r.call.best_ask != null ? formatMoney(r.call.best_ask, currency) : "—"}` : "—"}</td>
                        <td className={`num ${callItm}`}>
                          {r.call ? (
                            <button type="button" className="link" onClick={() => pickOptionLeg(r.call!)}>
                              {formatMoney(r.call.mark_price, currency)}
                            </button>
                          ) : "—"}
                        </td>
                        <td className="chain-strike-col">
                          <strong>{r.strike.toLocaleString()}</strong>
                          {r.is_atm && <small className="atm-badge">ATM</small>}
                        </td>
                        <td className={`num ${putItm}`}>
                          {r.put ? (
                            <button type="button" className="link" onClick={() => pickOptionLeg(r.put!)}>
                              {formatMoney(r.put.mark_price, currency)}
                            </button>
                          ) : "—"}
                        </td>
                        <td className={`num ${putItm}`}>{r.put ? `${r.put.best_bid != null ? formatMoney(r.put.best_bid, currency) : "—"} / ${r.put.best_ask != null ? formatMoney(r.put.best_ask, currency) : "—"}` : "—"}</td>
                        <td className={`num ${putItm}`}>{r.put?.delta ?? "—"}</td>
                        <td className={`num ${putItm}`}>{r.put?.mark_iv != null ? `${r.put.mark_iv}%` : "—"}</td>
                        <td className={`num ${putItm}`}>{r.put?.oi_contracts ?? "—"}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )
      )}

      {/* Close Position Confirmation Modal */}
      {closeModal && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setCloseModal(null); }}>
          <section className="panel modal-dialog" role="dialog" aria-modal="true" aria-labelledby="close-pos-title">
            <header className="modal-head">
              <div>
                <h2 id="close-pos-title">Close {closeModal.symbol}</h2>
                <p>Submit reduce-only {closeModal.side === "short" ? "BUY" : "SELL"} order against current {closeModal.abs_size}-contract position.</p>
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
                <button type="submit" className="danger" disabled={closeMut.isPending}>
                  {closeMut.isPending ? "Placing close order…" : "Confirm Close Position"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Execute 2-Leg ATM Straddle Confirmation Modal */}
      {straddleModal && chain.data?.atm_straddle && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setStraddleModal(false); }}>
          <section className="panel modal-dialog" role="dialog" aria-modal="true" aria-labelledby="straddle-exec-title">
            <header className="modal-head">
              <div>
                <h2 id="straddle-exec-title">Execute ATM Straddle · Strike {chain.data.atm_straddle.strike}</h2>
                <p>Places live paired orders on {chain.data.atm_straddle.call.symbol} and {chain.data.atm_straddle.put.symbol}.</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close modal" onClick={() => setStraddleModal(false)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                const s = chain.data!.atm_straddle!;
                straddleMut.mutate({
                  call_product_id: s.call.product_id,
                  put_product_id: s.put.product_id,
                  side: straddleSide,
                  size: Number(straddleSize),
                  order_type: straddleType,
                  call_limit_price: straddleType === "limit_order" ? String(s.call.mark_price) : undefined,
                  put_limit_price: straddleType === "limit_order" ? String(s.put.mark_price) : undefined,
                });
              }}
            >
              <div className="fields">
                <label>
                  Direction
                  <CustomSelect
                    ariaLabel="Straddle direction"
                    value={straddleSide}
                    onChange={(v) => setStraddleSide(v as "sell" | "buy")}
                    options={[
                      { value: "sell", label: "Sell Straddle (Short CE + PE)" },
                      { value: "buy", label: "Buy Straddle (Long CE + PE)" },
                    ]}
                  />
                </label>
                <label>
                  Lots per leg
                  <input type="number" min="1" required value={straddleSize} onChange={(e) => setStraddleSize(e.target.value)} />
                </label>
                <label>
                  Execution Type
                  <CustomSelect
                    ariaLabel="Straddle execution type"
                    value={straddleType}
                    onChange={(v) => setStraddleType(v as "market_order" | "limit_order")}
                    options={[
                      { value: "market_order", label: "Market Order" },
                      { value: "limit_order", label: "Limit at Mark Price" },
                    ]}
                  />
                </label>
              </div>
              <div className="actions end">
                <button type="button" className="secondary" onClick={() => setStraddleModal(false)}>Cancel</button>
                <button type="submit" disabled={straddleMut.isPending}>
                  {straddleMut.isPending ? "Executing…" : "Confirm Live Straddle"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Day-Wise Balance & Trade Breakdown Modal */}
      {selectedDay && modalDay && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setSelectedDay(null); }}>
          <section className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="day-detail-title">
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
                            <stop offset={doffset} stopColor="#10b981" stopOpacity={0.32} />
                            <stop offset={doffset} stopColor="#ef4444" stopOpacity={0.30} />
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
                          stroke={(pts.at(-1)?.unrealized_pnl_usd ?? 0) >= 0 ? "#10b981" : "#ef4444"}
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
                <div className="scroll compact">
                  <table>
                    <thead>
                      <tr>
                        <SortTh label="Time (IST)" sortKey="time" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Symbol" sortKey="symbol" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Side" sortKey="side" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Source" sortKey="source" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} />
                        <SortTh label="Size" sortKey="size" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Fill Price" sortKey="price" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Cashflow" sortKey="cashflow" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Gross P&L" sortKey="gross" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Fees" sortKey="fees" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                        <SortTh label="Net P&L" sortKey="net" sort={dayTradesTable.sort} onSort={dayTradesTable.toggleSort} num />
                      </tr>
                    </thead>
                    <tbody>
                      {dayTradesTable.pagedRows.map((t, idx) => (
                        <tr key={`${t.id ?? idx}`}>
                          <td>{t.time_ist.slice(11, 19)}</td>
                          <td><strong>{t.symbol}</strong></td>
                          <td><span className={t.side === "sell" ? "loss" : "gain"}>{t.side.toUpperCase()}</span></td>
                          <td>{t.source || t.order_type}</td>
                          <td className="num">{t.size ?? "—"}</td>
                          <td className="num">{formatMoney(t.fill_price, currency)}</td>
                          <td className={["num", toneClass(t.cashflow_usd)].join(" ")}>{fmtAcct(t.cashflow_usd, true)}</td>
                          <td className={["num", toneClass(t.gross_pnl_usd)].join(" ")}>{fmtAcct(t.gross_pnl_usd, true)}</td>
                          <td className="num">{fmtAcct(t.fees_usd)}</td>
                          <td className={["num", toneClass(t.net_pnl_usd)].join(" ")}>
                            <strong>{fmtAcct(t.net_pnl_usd, true)}</strong>
                          </td>
                        </tr>
                      ))}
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
        </div>
      )}
    </div>
  );
}
