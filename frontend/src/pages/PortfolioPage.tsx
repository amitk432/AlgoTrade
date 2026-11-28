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
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  cancelLiveOrder,
  closeLivePosition,
  editLiveOrder,
  getActiveTrades,
  getOptionChain,
  getPortfolioDayDetail,
  getPortfolioIntraday,
  getPortfolioOverview,
  getTradeHistory,
  placeLiveOrder,
  placeLiveStraddle,
  type DailyLedgerRow,
  type LivePosition,
  type OpenOrder,
  type OptionQuote,
} from "../api/portfolioApi";
import type { UserProfile } from "../api/authApi";
import { INR_PER_USD } from "../components/forms/BacktestCurrency";
import { profileThresholds } from "../components/forms/premiumThresholds";
import { ReplayCalendar } from "../components/forms/Calendar";
import { displayDate, displayDateTime } from "../components/forms/backtestDate";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Icon } from "../components/ui/Icon";
import { DataError, DataState, Notice, SectionHeading, requestError } from "../components/ui/Workspace";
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

  // Order / Close modals
  const [closeModal, setCloseModal] = useState<LivePosition | null>(null);
  const [closeSize, setCloseSize] = useState("");
  const [closeType, setCloseType] = useState<"market_order" | "limit_order">("market_order");
  const [closeLimit, setCloseLimit] = useState("");

  const [editModal, setEditModal] = useState<OpenOrder | null>(null);
  const [editLimit, setEditLimit] = useState("");
  const [editSize, setEditSize] = useState("");

  // Quick Order ticket (Active Trades)
  const [ticketProductId, setTicketProductId] = useState("");
  const [ticketSide, setTicketSide] = useState<"buy" | "sell">("sell");
  const [ticketType, setTicketType] = useState<"limit_order" | "market_order">("limit_order");
  const [ticketSize, setTicketSize] = useState("100");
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
    retry: false,
  });

  const active = useQuery({
    queryKey: ["portfolio-active"],
    queryFn: getActiveTrades,
    enabled: hasDelta && tab === "active",
    refetchInterval: 30000,
    retry: false,
  });

  const intraday = useQuery({
    queryKey: ["portfolio-intraday", intradayDate, intradaySymbol],
    queryFn: () => getPortfolioIntraday(intradayDate || undefined, intradaySymbol || undefined),
    enabled: hasDelta && tab === "active",
    refetchInterval: 30000,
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
    refetchInterval: tab === "chain" ? 10000 : false,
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

  const editMut = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: { product_id: number; limit_price?: string; size?: number } }) =>
      editLiveOrder(id, payload),
    onSuccess: () => {
      setEditModal(null);
      setActionNotice({ kind: "success", text: "Open order updated." });
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: requestError(e, "Could not update order.") }),
  });

  const cancelMut = useMutation({
    mutationFn: ({ id, productId }: { id: number; productId: number }) => cancelLiveOrder(id, productId),
    onSuccess: () => {
      setActionNotice({ kind: "success", text: "Open order cancelled." });
      invalidatePortfolio();
    },
    onError: (e) => setActionNotice({ kind: "error", text: requestError(e, "Could not cancel order.") }),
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

  function refreshActiveTab() {
    if (tab === "overview") void overview.refetch();
    if (tab === "active") {
      void active.refetch();
      void intraday.refetch();
    }
    if (tab === "history") void history.refetch();
    if (tab === "chain") void chain.refetch();
  }

  const spotDisplay =
    overview.data?.btc_spot_usd ?? active.data?.btc_spot_usd ?? chain.data?.btc_spot_usd ?? null;
  const xautSpotDisplay =
    overview.data?.xaut_spot_usd ?? active.data?.xaut_spot_usd ?? chain.data?.xaut_spot_usd ?? null;
  const fallbackDayRow: DailyLedgerRow | undefined = selectedDay
    ? overview.data?.daily_ledger.find((r) => r.date === selectedDay)
    : undefined;
  const modalDay = dayDetail.data ?? fallbackDayRow;

  const eqOffset = zeroSplitOffset(
    (overview.data?.charts.equity_curve ?? []).map((x) => x.cumulative_net_usd),
  );
  const lastCumNet = overview.data?.charts.equity_curve.at(-1)?.cumulative_net_usd ?? 0;

  const activeSeriesRaw = intradaySymbol
    ? (intraday.data?.trade_series ?? [])
    : (intraday.data?.portfolio_series ?? []);
  const activeStats = intradaySymbol ? intraday.data?.trade_stats : intraday.data?.portfolio_stats;
  const activeIntradayOffset = zeroSplitOffset(activeSeriesRaw.map((p) => p.unrealized_pnl_usd));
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
              <Icon name="activity" width="14" height="14" /> Active &amp; 1m Track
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
            <button type="button" className="secondary pill-btn" onClick={refreshActiveTab}>
              <Icon name="refresh" width="14" height="14" /> Refresh
            </button>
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
                    {formatMoney(overview.data.summary.total_balance_usd, currency)}
                    <small>
                      Avail {formatMoney(overview.data.summary.available_balance_usd, currency)} · Deposits {formatMoney(overview.data.summary.total_deposits_usd, currency)}
                      {overview.data.summary.total_withdrawals_usd > 0
                        ? ` · Withdrawn ${formatMoney(overview.data.summary.total_withdrawals_usd, currency)}`
                        : " · No withdrawals"}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Blocked Margin</dt>
                  <dd>
                    {formatMoney(overview.data.summary.blocked_margin_usd, currency)}
                    <small>{overview.data.summary.margin_utilization_pct}% utilization</small>
                  </dd>
                </div>
                <div>
                  <dt>Unrealized P&amp;L</dt>
                  <dd className={toneClass(overview.data.summary.unrealized_pnl_usd)}>
                    {formatMoney(overview.data.summary.unrealized_pnl_usd, currency, true)}
                    <small>{overview.data.summary.open_positions_count} open · {overview.data.summary.open_orders_count} working</small>
                  </dd>
                </div>
                <div>
                  <dt>Net Trading P&amp;L</dt>
                  <dd className={toneClass(overview.data.summary.net_realized_pnl_usd)}>
                    {formatMoney(overview.data.summary.net_realized_pnl_usd, currency, true)}
                    <small>
                      Gross {formatMoney(overview.data.summary.realized_pnl_usd, currency, true)} − Fees {formatMoney(overview.data.summary.total_fees_usd, currency)}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Orders Accuracy</dt>
                  <dd>
                    {overview.data.summary.win_rate_pct != null ? `${overview.data.summary.win_rate_pct}%` : "—"}
                    <small>
                      Orders Gross {formatMoney(overview.data.summary.orders_realized_gross_usd, currency, true)} · PF {overview.data.summary.profit_factor ?? "—"}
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
              <section className="panel analytics-charts-grid">
                <div>
                  <div className="monthly-head">
                    <h3>Day-Wise Closing Account Balance ({currency})</h3>
                    <span className="hint">End-of-day IST wallet balance</span>
                  </div>
                  <div className="chart-frame" aria-label="Closing balance curve">
                    <ResponsiveContainer width="100%" height={240}>
                      <AreaChart data={overview.data.charts.balance_curve}>
                        <defs>
                          <linearGradient id="portBalGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => formatMoney(Number(v), currency)} />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [formatMoney(v, currency), "Closing Balance"]}
                        />
                        <Area type="monotone" dataKey="closing_balance_usd" stroke="#3b82f6" strokeWidth={2} fill="url(#portBalGrad)" isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div>
                  <div className="monthly-head">
                    <h3>Daily Realized Net P&amp;L ({currency})</h3>
                    <span className="hint">Click a bar to inspect that day&apos;s trades</span>
                  </div>
                  <div className="chart-frame" aria-label="Daily realized P&L bar chart">
                    <ResponsiveContainer width="100%" height={240}>
                      <BarChart
                        data={overview.data.charts.daily_pnl}
                        onClick={(state) => {
                          const d = (state as { activeLabel?: string })?.activeLabel;
                          if (d) setSelectedDay(d);
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => formatMoney(Number(v), currency)} />
                        <ReferenceLine y={0} stroke="var(--border-control)" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [formatMoney(v, currency, true), "Daily Net P&L"]}
                        />
                        <Bar dataKey="net_pnl_usd" radius={[4, 4, 0, 0]} cursor="pointer" isAnimationActive={false}>
                          {overview.data.charts.daily_pnl.map((entry) => (
                            <Cell key={entry.date} fill={entry.net_pnl_usd >= 0 ? "#10b981" : "#ef4444"} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </section>
            ) : (
              <section className="panel">
                <DataState title="No ledger activity synced yet" detail="Once deposits or trades occur on Delta Exchange, your daily balance and P&L curves appear automatically." />
              </section>
            )}

            {overview.data.charts.drawdown_curve.length > 0 && (
              <section className="panel analytics-charts-grid">
                <div>
                  <div className="monthly-head">
                    <h3>Cumulative Order Net P&amp;L ({currency})</h3>
                    <span className="hint">Order fills &amp; settlements after fees</span>
                  </div>
                  <div className="chart-frame">
                    <ResponsiveContainer width="100%" height={210}>
                      <AreaChart data={overview.data.charts.equity_curve}>
                        <defs>
                          <linearGradient id="portEqSplit" x1="0" y1="0" x2="0" y2="1">
                            <stop offset={eqOffset} stopColor="#10b981" stopOpacity={0.28} />
                            <stop offset={eqOffset} stopColor="#ef4444" stopOpacity={0.26} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => formatMoney(Number(v), currency)} />
                        <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [formatMoney(v, currency, true), "Cumulative P&L"]}
                        />
                        <Area
                          type="monotone"
                          dataKey="cumulative_net_usd"
                          stroke={lastCumNet >= 0 ? "#10b981" : "#ef4444"}
                          strokeWidth={2}
                          fill="url(#portEqSplit)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div>
                  <div className="monthly-head">
                    <h3>Drawdown Curve ({currency})</h3>
                    <span className="hint">Max DD {formatMoney(overview.data.summary.max_drawdown_usd, currency)}</span>
                  </div>
                  <div className="chart-frame">
                    <ResponsiveContainer width="100%" height={210}>
                      <AreaChart data={overview.data.charts.drawdown_curve}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={displayDate} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => formatMoney(Number(v), currency)} />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => displayDate(String(l))}
                          formatter={(v: number) => [formatMoney(v, currency, true), "Drawdown"]}
                        />
                        <Area type="monotone" dataKey="drawdown_usd" stroke="#ef4444" fill="#ef4444" fillOpacity={0.18} isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </section>
            )}

            <section className="panel">
              <SectionHeading
                title={`Day-Wise Account Balance & Trading Ledger (${overview.data.daily_ledger.length} days)`}
                description="Daily opening/closing wallet balances reconciled with deposits, settlements, order P&L, and fees. Click any date to inspect that day's trades and 1-minute equity timeline."
              />
              {overview.data.daily_ledger.length === 0 ? (
                <DataState title="No daily records yet" />
              ) : (
                <div className="scroll compact">
                  <table>
                    <thead>
                      <tr>
                        <th>Date (IST)</th>
                        <th className="num">Opening Bal</th>
                        <th className="num">Deposits</th>
                        <th className="num">Withdrawals</th>
                        <th className="num">Gross Trade P&amp;L</th>
                        <th className="num">Fees</th>
                        <th className="num">Net P&amp;L</th>
                        <th className="num">Closing Bal</th>
                        <th className="num">Trades (W/L)</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {overview.data.daily_ledger.map((d) => (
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
                          <td className="num">{formatMoney(d.opening_balance_usd, currency)}</td>
                          <td className="num">{d.deposits_usd ? formatMoney(d.deposits_usd, currency, true) : "—"}</td>
                          <td className="num loss">{d.withdrawals_usd ? formatMoney(-d.withdrawals_usd, currency, true) : "—"}</td>
                          <td className={["num", toneClass(d.gross_pnl_usd)].join(" ")}>{formatMoney(d.gross_pnl_usd, currency, true)}</td>
                          <td className="num">{formatMoney(d.fees_usd, currency)}</td>
                          <td className={["num", toneClass(d.net_pnl_usd)].join(" ")}>
                            <strong>{formatMoney(d.net_pnl_usd, currency, true)}</strong>
                          </td>
                          <td className="num"><strong>{formatMoney(d.closing_balance_usd, currency)}</strong></td>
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
              )}
            </section>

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
                        <td className="num">{formatMoney(b.balance, currency)}</td>
                        <td className="num">{formatMoney(b.available_balance, currency)}</td>
                        <td className="num">{formatMoney(b.order_margin + b.position_margin, currency)}</td>
                      </tr>
                    ))}
                    {overview.data.charts.by_contract_type.map((c) => (
                      <tr key={c.contract_type}>
                        <td>{c.contract_type.replaceAll("_", " ")}</td>
                        <td className="num">{c.trades ?? c.fills ?? 0} trades</td>
                        <td className={["num", toneClass(c.gross_pnl_usd)].join(" ")}>{formatMoney(c.gross_pnl_usd, currency, true)}</td>
                        <td className={["num", toneClass(c.net_pnl_usd)].join(" ")}>{formatMoney(c.net_pnl_usd, currency, true)}</td>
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
              />
              {active.data.positions.length === 0 ? (
                <DataState title="No open positions" detail="Active positions appear here with real-time unrealized P&L and Greeks once trades are open." />
              ) : (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th>Side</th>
                        <th className="num">Size</th>
                        <th className="num">Entry</th>
                        <th className="num">Mark</th>
                        <th className="num">Unrealized P&amp;L</th>
                        <th className="num">Margin</th>
                        <th>Expiry</th>
                        <th>Greeks (Δ / Θ / ν)</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {active.data.positions.map((pos) => (
                        <tr
                          key={pos.symbol}
                          className={intradaySymbol === pos.symbol ? "clickable-row is-selected-row" : "clickable-row"}
                          onClick={() => setIntradaySymbol(pos.symbol)}
                        >
                          <td><strong>{pos.symbol}</strong></td>
                          <td><span className={pos.side === "short" ? "pill pill-loss" : "pill pill-gain"}>{pos.side.toUpperCase()}</span></td>
                          <td className="num">{pos.abs_size}</td>
                          <td className="num">{formatMoney(pos.entry_price, currency)}</td>
                          <td className="num">{formatMoney(pos.mark_price, currency)}</td>
                          <td className={["num", toneClass(pos.unrealized_pnl_usd)].join(" ")}>
                            {formatMoney(pos.unrealized_pnl_usd, currency, true)}
                          </td>
                          <td className="num">{formatMoney(pos.margin_usd, currency)}</td>
                          <td>{expiryCountdown(pos.minutes_to_expiry)}</td>
                          <td>
                            {pos.greeks
                              ? `${pos.greeks.delta.toFixed(3)} / ${pos.greeks.theta.toFixed(1)} / ${pos.greeks.vega.toFixed(1)}`
                              : "—"}
                          </td>
                          <td>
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
              )}
            </section>

            <section className="panel">
              <SectionHeading
                title={intradaySymbol ? `Intraday P&L Timeline · ${intradaySymbol}` : "Intraday Active Portfolio P&L Timeline"}
                description={`Minute-by-minute mark-to-market tracking (${activeSeriesRaw.length} samples on ${intraday.data?.date ? displayDate(intraday.data.date) : "today"}).`}
                action={
                  <div className="actions">
                    <CustomSelect
                      compact
                      ariaLabel="Select tracked trade symbol"
                      value={intradaySymbol}
                      options={intradaySymbolOptions}
                      onChange={setIntradaySymbol}
                    />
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
                  <dt>Highest Unrealized P&amp;L</dt>
                  <dd className={toneClass(activeStats?.peak_usd)}>
                    {activeStats?.peak_usd != null ? formatMoney(activeStats.peak_usd, currency, true) : "—"}
                    <small>{activeStats?.peak_time_ist ? `at ${activeStats.peak_time_ist} IST` : "Awaiting samples"}</small>
                  </dd>
                </div>
                <div>
                  <dt>Lowest Unrealized P&amp;L</dt>
                  <dd className={toneClass(activeStats?.trough_usd)}>
                    {activeStats?.trough_usd != null ? formatMoney(activeStats.trough_usd, currency, true) : "—"}
                    <small>{activeStats?.trough_time_ist ? `at ${activeStats.trough_time_ist} IST` : "Awaiting samples"}</small>
                  </dd>
                </div>
                <div>
                  <dt>Profitable Samples</dt>
                  <dd className={activeStats?.time_in_profit_pct != null && activeStats.time_in_profit_pct >= 50 ? "gain" : ""}>
                    {activeStats?.time_in_profit_pct != null ? `${activeStats.time_in_profit_pct}%` : "—"}
                    <small>
                      {activeStats ? `${activeStats.minutes_in_profit} positive · ${activeStats.minutes_in_loss} negative` : "Awaiting samples"}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Recorded Samples</dt>
                  <dd>
                    {activeSeriesRaw.length}
                    <small>Up to one sample per minute</small>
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
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                      <XAxis dataKey={sampleTime} type="number" domain={["dataMin", "dataMax"]} ticks={activeSeriesRaw.map(sampleTime)} tickFormatter={(stamp) => intradayClock.format(stamp)} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                      <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => formatMoney(Number(v), currency, true)} />
                      <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                      <Tooltip
                        contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                        formatter={(v: number) => [formatMoney(v, currency, true), intradaySymbol ? `${intradaySymbol} P&L` : "Portfolio MTM"]}
                        labelFormatter={(stamp) => `${intradayClock.format(stamp)} IST`}
                      />
                      <Area
                        type="monotone"
                        dataKey="unrealized_pnl_usd"
                        stroke={(activeSeriesRaw.at(-1)?.unrealized_pnl_usd ?? 0) >= 0 ? "#10b981" : "#ef4444"}
                        strokeWidth={2}
                        fill="url(#intradaySplit)"
                        dot={activeSeriesRaw.length < 20}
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
                title={`Working Orders (${active.data.open_orders.length})`}
                description="Modify limit prices/sizes or cancel active working orders."
              />
              {active.data.open_orders.length === 0 ? (
                <DataState title="No open working orders" />
              ) : (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Symbol</th>
                        <th>Side</th>
                        <th>Type</th>
                        <th className="num">Unfilled / Size</th>
                        <th className="num">Limit Price</th>
                        <th>Flags</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {active.data.open_orders.map((ord) => (
                        <tr key={ord.id}>
                          <td>#{ord.id}</td>
                          <td><strong>{ord.symbol}</strong></td>
                          <td><span className={ord.side === "sell" ? "loss" : "gain"}>{ord.side.toUpperCase()}</span></td>
                          <td>{ord.order_type.replaceAll("_", " ")}</td>
                          <td className="num">{ord.unfilled_size} / {ord.size}</td>
                          <td className="num">{ord.limit_price != null ? formatMoney(ord.limit_price, currency) : "Market"}</td>
                          <td>{ord.reduce_only ? "Reduce-Only" : "Standard"}</td>
                          <td>
                            <div className="actions">
                              {ord.limit_price != null && (
                                <button
                                  type="button"
                                  className="secondary row-action"
                                  onClick={() => {
                                    setEditModal(ord);
                                    setEditLimit(String(ord.limit_price ?? ""));
                                    setEditSize(String(ord.size));
                                  }}
                                >
                                  Edit
                                </button>
                              )}
                              <button
                                type="button"
                                className="danger row-action"
                                disabled={cancelMut.isPending}
                                onClick={() => cancelMut.mutate({ id: ord.id, productId: ord.product_id })}
                              >
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                        {formatMoney(history.data.summary.realized_pnl_usd, currency, true)}
                      </dd>
                    </div>
                    <div>
                      <dt>Total Fees</dt>
                      <dd>{formatMoney(history.data.summary.total_fees_usd, currency)}</dd>
                    </div>
                    <div>
                      <dt>Net P&amp;L</dt>
                      <dd className={toneClass(history.data.summary.net_pnl_usd)}>
                        {formatMoney(history.data.summary.net_pnl_usd, currency, true)}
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
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Time (IST)</th>
                            <th>Symbol</th>
                            <th>Side</th>
                            <th className="num">Size</th>
                            <th className="num">Price</th>
                            <th>Role</th>
                            <th className="num">Commission Fee</th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.data.fills.map((f) => (
                            <tr key={f.id}>
                              <td>{displayDateTime(f.created_at)}</td>
                              <td><strong>{f.symbol}</strong></td>
                              <td><span className={f.side === "sell" ? "loss" : "gain"}>{f.side.toUpperCase()}</span></td>
                              <td className="num">{f.size}</td>
                              <td className="num">{formatMoney(f.price, currency)}</td>
                              <td>{f.role || f.fill_type || "—"}</td>
                              <td className="num">{formatMoney(f.fee_usd, currency)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Time (IST)</th>
                            <th>Symbol</th>
                            <th>Side</th>
                            <th>Source</th>
                            <th>State</th>
                            <th className="num">Size</th>
                            <th className="num">Fill / Limit</th>
                            <th className="num">Cashflow</th>
                            <th className="num">Gross P&amp;L</th>
                            <th className="num">Fees</th>
                            <th className="num">Net P&amp;L</th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.data.orders.map((o) => (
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
                                {o.cashflow_usd != null ? formatMoney(o.cashflow_usd, currency, true) : "—"}
                              </td>
                              <td className={["num", toneClass(o.gross_pnl_usd)].join(" ")}>
                                {o.gross_pnl_usd != null ? formatMoney(o.gross_pnl_usd, currency, true) : "—"}
                              </td>
                              <td className="num">{o.fees_usd != null ? formatMoney(o.fees_usd, currency) : "—"}</td>
                              <td className={["num", toneClass(o.net_pnl_usd)].join(" ")}>
                                <strong>{o.net_pnl_usd != null ? formatMoney(o.net_pnl_usd, currency, true) : "—"}</strong>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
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
                            navigate("/");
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
                description="Click any Bid/Mark price to prefill the live order ticket."
                action={
                  <div className="chain-expiry-picker">
                    <CustomSelect
                      compact
                      ariaLabel="Select option expiry"
                      value={chain.data.selected_expiry || ""}
                      onChange={setSelectedExpiry}
                      options={chain.data.expiries.map((exp) => ({ value: exp, label: displayDate(exp) }))}
                    />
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
                    {chain.data.rows.map((r) => (
                      <tr key={r.strike} className={r.is_atm ? "chain-atm-row" : undefined}>
                        <td className="num">{r.call?.oi_contracts ?? "—"}</td>
                        <td className="num">{r.call?.mark_iv != null ? `${r.call.mark_iv}%` : "—"}</td>
                        <td className="num">{r.call?.delta ?? "—"}</td>
                        <td className="num">{r.call ? `${r.call.best_bid != null ? formatMoney(r.call.best_bid, currency) : "—"} / ${r.call.best_ask != null ? formatMoney(r.call.best_ask, currency) : "—"}` : "—"}</td>
                        <td className="num">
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
                        <td className="num">
                          {r.put ? (
                            <button type="button" className="link" onClick={() => pickOptionLeg(r.put!)}>
                              {formatMoney(r.put.mark_price, currency)}
                            </button>
                          ) : "—"}
                        </td>
                        <td className="num">{r.put ? `${r.put.best_bid != null ? formatMoney(r.put.best_bid, currency) : "—"} / ${r.put.best_ask != null ? formatMoney(r.put.best_ask, currency) : "—"}` : "—"}</td>
                        <td className="num">{r.put?.delta ?? "—"}</td>
                        <td className="num">{r.put?.mark_iv != null ? `${r.put.mark_iv}%` : "—"}</td>
                        <td className="num">{r.put?.oi_contracts ?? "—"}</td>
                      </tr>
                    ))}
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
            <SectionHeading
              id="close-pos-title"
              title={`Close ${closeModal.symbol}`}
              description={`Submit reduce-only ${closeModal.side === "short" ? "BUY" : "SELL"} order against current ${closeModal.abs_size}-contract position.`}
            />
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

      {/* Edit Open Order Modal */}
      {editModal && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setEditModal(null); }}>
          <section className="panel modal-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-ord-title">
            <SectionHeading id="edit-ord-title" title={`Modify Order #${editModal.id}`} description={editModal.symbol} />
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                editMut.mutate({
                  id: editModal.id,
                  payload: { product_id: editModal.product_id, limit_price: editLimit, size: Number(editSize) },
                });
              }}
            >
              <div className="fields">
                <label>
                  Limit Price (USD)
                  <input type="number" min="0.01" step="0.01" required value={editLimit} onChange={(e) => setEditLimit(e.target.value)} />
                </label>
                <label>
                  Total Size
                  <input type="number" min="1" required value={editSize} onChange={(e) => setEditSize(e.target.value)} />
                </label>
              </div>
              <div className="actions end">
                <button type="button" className="secondary" onClick={() => setEditModal(null)}>Cancel</button>
                <button type="submit" disabled={editMut.isPending}>{editMut.isPending ? "Updating…" : "Save Order Changes"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Execute 2-Leg ATM Straddle Confirmation Modal */}
      {straddleModal && chain.data?.atm_straddle && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setStraddleModal(false); }}>
          <section className="panel modal-dialog" role="dialog" aria-modal="true" aria-labelledby="straddle-exec-title">
            <SectionHeading
              id="straddle-exec-title"
              title={`Execute ATM Straddle · Strike ${chain.data.atm_straddle.strike}`}
              description={`Places live paired orders on ${chain.data.atm_straddle.call.symbol} and ${chain.data.atm_straddle.put.symbol}.`}
            />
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
                  Opening {formatMoney(modalDay.opening_balance_usd, currency)} → Closing {formatMoney(modalDay.closing_balance_usd, currency)} · {modalDay.trade_count} trades ({modalDay.wins}W / {modalDay.losses}L)
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close day detail" onClick={() => setSelectedDay(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <dl className="kpis">
              <div>
                <dt>Opening Balance</dt>
                <dd>{formatMoney(modalDay.opening_balance_usd, currency)}</dd>
              </div>
              <div>
                <dt>Deposits / Withdrawals</dt>
                <dd>
                  {modalDay.deposits_usd ? formatMoney(modalDay.deposits_usd, currency, true) : formatMoney(0, currency)}
                  <small>Withdrawn: {modalDay.withdrawals_usd ? formatMoney(-modalDay.withdrawals_usd, currency, true) : formatMoney(0, currency)}</small>
                </dd>
              </div>
              <div>
                <dt>Gross Trade P&amp;L</dt>
                <dd className={toneClass(modalDay.gross_pnl_usd)}>
                  {formatMoney(modalDay.gross_pnl_usd, currency, true)}
                  <small>Cashflow {formatMoney(modalDay.trading_cashflow_usd, currency, true)} · Settle {formatMoney(modalDay.settlements_usd, currency, true)}</small>
                </dd>
              </div>
              <div>
                <dt>Commissions &amp; Fees</dt>
                <dd>{formatMoney(modalDay.fees_usd, currency)}</dd>
              </div>
              <div>
                <dt>Net Day P&amp;L</dt>
                <dd className={toneClass(modalDay.net_pnl_usd)}>
                  {formatMoney(modalDay.net_pnl_usd, currency, true)}
                </dd>
              </div>
              <div>
                <dt>Closing Balance</dt>
                <dd>{formatMoney(modalDay.closing_balance_usd, currency)}</dd>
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
                        Peak {dstats.peak_usd != null ? formatMoney(dstats.peak_usd, currency, true) : "—"} ({dstats.peak_time_ist ?? "—"}) · Trough {dstats.trough_usd != null ? formatMoney(dstats.trough_usd, currency, true) : "—"} ({dstats.trough_time_ist ?? "—"}) · {dstats.time_in_profit_pct == null ? "—" : `${dstats.time_in_profit_pct}% profitable samples`}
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
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => formatMoney(Number(v), currency, true)} />
                        <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          formatter={(v: number) => [formatMoney(v, currency, true), selectedDaySymbol || "Portfolio MTM"]}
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
                <div className="scroll compact">
                  <table>
                    <thead>
                      <tr>
                        <th>Time (IST)</th>
                        <th>Symbol</th>
                        <th>Side</th>
                        <th>Source</th>
                        <th className="num">Size</th>
                        <th className="num">Fill Price</th>
                        <th className="num">Cashflow</th>
                        <th className="num">Gross P&amp;L</th>
                        <th className="num">Fees</th>
                        <th className="num">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {modalDay.trades.map((t, idx) => (
                        <tr key={`${t.id ?? idx}`}>
                          <td>{t.time_ist.slice(11, 19)}</td>
                          <td><strong>{t.symbol}</strong></td>
                          <td><span className={t.side === "sell" ? "loss" : "gain"}>{t.side.toUpperCase()}</span></td>
                          <td>{t.source || t.order_type}</td>
                          <td className="num">{t.size ?? "—"}</td>
                          <td className="num">{formatMoney(t.fill_price, currency)}</td>
                          <td className={["num", toneClass(t.cashflow_usd)].join(" ")}>{formatMoney(t.cashflow_usd, currency, true)}</td>
                          <td className={["num", toneClass(t.gross_pnl_usd)].join(" ")}>{formatMoney(t.gross_pnl_usd, currency, true)}</td>
                          <td className="num">{formatMoney(t.fees_usd, currency)}</td>
                          <td className={["num", toneClass(t.net_pnl_usd)].join(" ")}>
                            <strong>{formatMoney(t.net_pnl_usd, currency, true)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
