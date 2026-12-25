import { api } from "./axios";

export interface BalanceItem {
  asset_symbol: string;
  balance: number;
  available_balance: number;
  order_margin: number;
  position_margin: number;
  unrealized_pnl: number;
  balance_usd: number;
}

export interface LivePosition {
  product_id: number;
  symbol: string;
  contract_type: string;
  side: "long" | "short";
  size: number;
  abs_size: number;
  entry_price: number;
  mark_price: number;
  spot_price: number | null;
  unrealized_pnl_usd: number;
  realized_pnl_usd: number;
  margin_usd: number;
  liquidation_price: number | null;
  contract_value: number;
  expiry_date: string | null;
  minutes_to_expiry: number | null;
  expiry_remaining?: string | null;
  entry_time_utc?: string | null;
  entry_time_ist?: string | null;
  entry_spot_usd?: number | null;
  greeks: { delta: number; gamma: number; theta: number; vega: number } | null;
}

export interface OpenOrder {
  id: number;
  product_id: number;
  symbol: string;
  side: "buy" | "sell";
  order_type: string;
  stop_order_type?: string | null;
  state: string;
  size: number;
  unfilled_size: number;
  limit_price: number | null;
  stop_price: number | null;
  reduce_only: boolean;
  created_at: string;
}

export interface DailyLedgerTrade {
  id: number | string | null;
  time_ist: string;
  date_ist: string;
  symbol: string;
  contract_type: string;
  side: string;
  order_type: string;
  stop_order_type?: string | null;
  stop_price?: number | null;
  filled?: boolean;
  size: number | null;
  fill_price: number;
  cashflow_usd: number;
  gross_pnl_usd: number;
  fees_usd: number;
  net_pnl_usd: number;
  source: string;
}

export interface DailyLedgerRow {
  date: string;
  opening_balance_usd: number;
  closing_balance_usd: number;
  deposits_usd: number;
  withdrawals_usd: number;
  trading_cashflow_usd: number;
  settlements_usd: number;
  gross_pnl_usd: number;
  fees_usd: number;
  net_pnl_usd: number;
  balance_change_ex_deposits_usd: number;
  cumulative_net_pnl_usd: number;
  drawdown_usd: number;
  trade_count: number;
  wins: number;
  losses: number;
  trades: DailyLedgerTrade[];
}

export interface IntradayStats {
  peak_usd: number | null;
  peak_time_ist: string | null;
  trough_usd: number | null;
  trough_time_ist: string | null;
  minutes_in_profit: number;
  minutes_in_loss: number;
  time_in_profit_pct: number | null;
}

export interface IntradayPayload {
  date: string;
  samples_count: number;
  portfolio_series: {
    time_ist: string;
    sampled_at: string;
    total_balance_usd: number;
    unrealized_pnl_usd: number;
    realized_today_usd?: number;
    fees_today_usd?: number;
    day_pnl_usd?: number;
    equity_usd: number;
    btc_spot_usd: number | null;
    positions_count: number;
    active_trades?: string[];
  }[];
  portfolio_stats: IntradayStats;
  equity_stats?: IntradayStats;
  day_summary?: {
    opening_balance_usd: number;
    gross_realized_usd: number;
    fees_usd: number;
    net_realized_usd: number;
  };
  tracked_symbols: string[];
  selected_symbol: string | null;
  trade_series: {
    time_ist: string;
    sampled_at: string;
    unrealized_pnl_usd: number;
    mark_price: number;
    entry_price: number;
    btc_spot_usd: number | null;
    side: string;
    size: number;
  }[];
  trade_stats: IntradayStats;
}

export interface PortfolioDayDetail extends DailyLedgerRow {
  intraday: IntradayPayload | null;
  exit_reasons?: Record<string, string>;
}

export interface PortfolioOverview {
  inr_per_usd: number;
  btc_spot_usd: number | null;
  xaut_spot_usd: number | null;
  summary: {
    total_balance_usd: number;
    available_balance_usd: number;
    blocked_margin_usd: number;
    margin_utilization_pct: number;
    unrealized_pnl_usd: number;
    total_deposits_usd: number;
    total_withdrawals_usd: number;
    total_referral_usd: number;
    realized_pnl_usd: number;
    orders_realized_gross_usd: number;
    total_fees_usd: number;
    net_realized_pnl_usd: number;
    net_account_pnl_usd: number;
    max_drawdown_usd: number;
    open_positions_count: number;
    open_orders_count: number;
    fills_sampled: number;
    orders_sampled: number;
    win_rate_pct: number | null;
    profit_factor: number | null;
    best_fill_pnl_usd: number | null;
    worst_fill_pnl_usd: number | null;
  };
  net_greeks: { delta: number; gamma: number; theta: number; vega: number };
  balances: BalanceItem[];
  positions: LivePosition[];
  daily_ledger: DailyLedgerRow[];
  charts: {
    balance_curve: { date: string; closing_balance_usd: number; deposits_usd: number }[];
    equity_curve: { date: string; daily_net_usd: number; cumulative_net_usd: number; fees_usd: number }[];
    drawdown_curve: { date: string; drawdown_usd: number }[];
    daily_pnl: { date: string; gross_pnl_usd: number; net_pnl_usd: number; fees_usd: number; trade_count: number }[];
    by_contract_type: { contract_type: string; trades: number; fills?: number; gross_pnl_usd: number; fees_usd: number; net_pnl_usd: number }[];
  };
}

export interface DefaultSlTpGroup {
  key: string;
  label: string;
  kind: "straddle" | "single";
  symbols: string[];
  entry_notional_usd: number;
  sl_usd: number;
  tp_usd: number;
  upnl_usd: number;
  realizable_pnl_usd: number;
}

export interface ActiveTradesPayload {
  inr_per_usd: number;
  btc_spot_usd: number | null;
  xaut_spot_usd: number | null;
  positions: LivePosition[];
  open_orders: OpenOrder[];
  estimated_fees_usd?: number;
  breakeven_active?: boolean;
  breakeven_floor_usd?: number | null;
  default_sl_tp?: DefaultSlTpGroup[];
}

export interface FillRow {
  id: number;
  order_id: number;
  symbol: string;
  contract_type: string;
  side: string;
  size: number;
  price: number;
  role: string;
  fee_usd: number;
  realized_pnl_usd?: number;
  fill_type?: string;
  created_at: string;
}

export interface HistoricalOrderRow {
  id: number;
  symbol: string;
  contract_type?: string;
  side: string;
  order_type: string;
  stop_order_type?: string | null;
  stop_price?: number | null;
  filled?: boolean;
  state: string;
  size: number;
  limit_price: number | null;
  average_fill_price: number | null;
  cashflow_usd?: number;
  gross_pnl_usd?: number;
  fees_usd?: number;
  net_pnl_usd?: number;
  source?: string;
  cancellation_reason?: string | null;
  created_at: string;
}

export interface TradeHistoryPayload {
  inr_per_usd: number;
  summary: {
    fills_count: number;
    orders_count: number;
    realized_pnl_usd: number;
    total_fees_usd: number;
    net_pnl_usd: number;
    wins: number;
    losses: number;
  };
  fills: FillRow[];
  orders: HistoricalOrderRow[];
  /** Order id -> why the app closed it. */
  exit_reasons?: Record<string, string>;
}

export async function getPortfolioOverview(): Promise<PortfolioOverview> {
  return (await api.get<PortfolioOverview>("/portfolio/overview")).data;
}

export async function getPortfolioDayDetail(day: string): Promise<PortfolioDayDetail> {
  return (await api.get<PortfolioDayDetail>(`/portfolio/day/${encodeURIComponent(day)}`)).data;
}

export async function getPortfolioIntraday(date?: string, symbol?: string): Promise<IntradayPayload> {
  return (await api.get<IntradayPayload>("/portfolio/intraday", { params: { date, symbol } })).data;
}

export async function triggerTrackNow(): Promise<{ captured: boolean; snapshot: unknown }> {
  return (await api.post<{ captured: boolean; snapshot: unknown }>("/portfolio/track-now")).data;
}

export async function getActiveTrades(): Promise<ActiveTradesPayload> {
  return (await api.get<ActiveTradesPayload>("/portfolio/active")).data;
}

export async function getTradeHistory(params?: {
  start_date?: string;
  end_date?: string;
  symbol?: string;
  side?: string;
  contract_type?: string;
}): Promise<TradeHistoryPayload> {
  return (await api.get<TradeHistoryPayload>("/portfolio/history", { params })).data;
}

export interface LotBalancePreview {
  mode: "total_split" | "ce_to_pe" | "pe_to_ce";
  base_side: "CE" | "PE" | null;
  ce_lots: number;
  pe_lots: number;
  total_lots: number;
  ce_lots_raw: number;
  pe_lots_raw: number;
  ce_premium: number;
  pe_premium: number;
  contract_value: number;
  ce_btc_qty: number;
  pe_btc_qty: number;
  ce_premium_value_usd: number;
  pe_premium_value_usd: number;
  total_premium_value_usd: number;
  premium_imbalance_usd: number;
  premium_imbalance_pct: number;
  call_symbol?: string | null;
  put_symbol?: string | null;
  price_source?: "mark" | "bid";
}

export async function previewLotBalance(payload: {
  mode?: "total_split" | "ce_to_pe" | "pe_to_ce";
  total_lots?: number;
  base_lots?: number;
  call_product_id?: number;
  put_product_id?: number;
  ce_premium?: number;
  pe_premium?: number;
  price_source?: "mark" | "bid";
  symbol?: "BTC" | "XAUT";
}): Promise<LotBalancePreview> {
  return (await api.post<LotBalancePreview>("/portfolio/lot-balance/preview", payload)).data;
}

/** One key per submission: if the network repeats the request, the server returns the first result instead of a second order. */
function submission() {
  // randomUUID exists only on https and localhost.
  const key = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("");
  return { headers: { "Idempotency-Key": key } };
}

export async function placeLiveStraddle(payload: {
  call_product_id: number;
  put_product_id: number;
  side: "buy" | "sell";
  size?: number;
  normalize_lots?: boolean;
  total_lots?: number;
  normalize_price_source?: "mark" | "bid";
  order_type: "market_order" | "limit_order";
  call_limit_price?: string;
  put_limit_price?: string;
  reduce_only?: boolean;
  leverage?: number;
}) {
  return (await api.post<{ call_order: Record<string, unknown>; put_order: Record<string, unknown>; lot_balance?: LotBalancePreview | null }>("/portfolio/straddle", payload, submission())).data;
}

export async function placeLiveOrder(payload: {
  product_id: number;
  side: "buy" | "sell";
  size: number;
  order_type: "market_order" | "limit_order";
  limit_price?: string;
  reduce_only?: boolean;
  leverage?: number;
}) {
  return (await api.post<{ order: Record<string, unknown> }>("/portfolio/orders", payload, submission())).data;
}

export async function editLiveOrder(
  orderId: number,
  payload: { product_id: number; limit_price?: string; size?: number },
) {
  return (await api.put<{ order: Record<string, unknown> }>(`/portfolio/orders/${orderId}`, payload)).data;
}

export async function cancelLiveOrder(orderId: number, productId: number) {
  return (await api.delete(`/portfolio/orders/${orderId}`, { params: { product_id: productId } })).data;
}

export async function closeAllLivePositions(positions: Pick<LivePosition, "product_id" | "size">[]) {
  return (await api.post<{ requested: number; submitted: number; failed_symbols: string[] }>(
    "/portfolio/positions/close-all", { positions },
  )).data;
}

export async function setPositionsBreakeven(enabled: boolean) {
  return (await api.post<{ enabled: boolean; fee_floor_usd: number | null; position_count: number; unrealized_pnl_usd?: number }>(
    "/portfolio/positions/breakeven", { enabled },
  )).data;
}

export async function closeLivePosition(payload: {
  product_id: number;
  current_size: number;
  close_size?: number;
  order_type?: "market_order" | "limit_order";
  limit_price?: string;
}) {
  return (await api.post("/portfolio/positions/close", payload, submission())).data;
}

export async function sendActiveTradeEmail(): Promise<{ sent: boolean; positions_count: number; unrealized_pnl_usd: number }> {
  return (await api.post("/portfolio/active/send-ai-email")).data;
}
