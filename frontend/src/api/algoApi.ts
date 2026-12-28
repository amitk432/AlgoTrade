import { api } from "./axios";

export interface AlgoStrategy {
  id: number;
  name: string;
  strategy_type: "btc_atm_straddle" | "xaut_atm_straddle";
  is_active: boolean;
  execution_mode: "paper" | "live";
  symbol: "BTC" | "XAUT";
  expiry_mode: "daily" | "next_day" | "weekly";
  call_moneyness?: string;
  put_moneyness?: string;
  entry_time_ist: string;
  exit_time_ist: string;
  exit_next_day: boolean;
  active_days: number[];
  lots_per_leg: number;
  sizing_mode?: "fixed" | "balanced" | "auto_pct";
  capital_allocation_pct?: number | null;
  margin_buffer_pct?: number;
  virtual_capital_usd?: number | null;
  capital_ceiling_usd?: number | null;
  max_total_lots?: number | null;
  max_sl_risk_pct?: number | null;
  clamp_to_bid_depth?: boolean;
  normalize_lots_enabled?: boolean;
  total_lots?: number | null;
  normalize_price_source?: "mark" | "bid";
  leverage: number;
  max_leverage_cap?: number | null;
  sideways_filter_enabled: boolean;
  max_spot_move_pct: number;
  prem_diff_filter_enabled?: boolean;
  max_prem_diff_pct?: number;
  prem_diff_scan_before_minutes?: number;
  prem_diff_enter_on_timeout?: boolean;
  prem_diff_price_source?: "mark" | "bid";
  combined_prem_filter_enabled?: boolean;
  min_combined_premium_usd: number;
  max_combined_premium_usd?: number | null;
  combined_stop_loss_usd: number;
  combined_sl_unit: "percent" | "points" | "usd";
  combined_take_profit_usd: number;
  combined_tp_unit: "percent" | "points" | "usd";
  trailing_sl_enabled: boolean;
  trailing_sl_activate_usd: number;
  trailing_activate_unit?: "usd" | "percent";
  trailing_sl_offset_usd: number;
  trailing_offset_unit?: "usd" | "percent";
  disable_tp_on_trailing?: boolean;
  breakeven_enabled: boolean;
  move_sl_to_breakeven_usd: number;
  breakeven_unit?: "usd" | "percent";
  breakeven_buffer_usd: number;
  trailing_peak_pnl_usd: number | null;
  trailing_floor_pnl_usd: number | null;
  last_entered_date_ist: string | null;
  last_run_at: string | null;
  created_at?: string | null;
  edited_at?: string | null;
  last_status: string | null;
  last_message: string | null;
  total_runs: number;
  total_pnl_usd: number;
  stats?: {
    total_cycles: number;
    closed_cycles: number;
    open_cycles: number;
    wins: number;
    losses: number;
    win_rate_pct: number | null;
    gross_pnl_usd: number;
    fees_usd: number;
    net_pnl_usd: number;
    best_cycle_usd: number | null;
    worst_cycle_usd: number | null;
    equity_curve: Array<{
      cycle_id: number;
      time: string;
      pnl_usd: number;
      cumulative_pnl_usd: number;
      status: string;
    }>;
  };
}

export interface AlgoChartPoint {
  mode: string;
  cycle_id: number;
  algo_id: number;
  algo_name: string;
  symbol?: "BTC" | "XAUT" | string;
  time: string;
  pnl_usd: number;
  cumulative_pnl_usd: number;
  status: string;
}

export interface AlgoExecutionLog {
  id: number;
  algo_id: number;
  symbol?: "BTC" | "XAUT" | string;
  event_type: string;
  mode: string;
  btc_spot_usd: number | null;
  combined_pnl_usd: number | null;
  details: string;
  created_at: string | null;
}

export interface AlgoTradeOrderItem {
  action: string;
  leg?: string;
  symbol: string;
  side?: string;
  size?: number;
  price?: number;
  order_id?: string | number;
  status?: string;
  time_utc?: string;
}

export interface AlgoTradeCycle {
  id: number;
  algo_id: number;
  algo_name: string;
  symbol?: "BTC" | "XAUT" | string;
  mode: string;
  status: string;
  leverage: number;
  entry_time_utc: string | null;
  exit_time_utc: string | null;
  entry_spot_usd: number | null;
  exit_spot_usd: number | null;
  starting_capital_usd: number | null;
  ending_capital_usd: number | null;
  capital_return_pct: number | null;
  call_symbol: string;
  put_symbol: string;
  lots_per_leg: number;
  call_lots?: number | null;
  put_lots?: number | null;
  entry_combined_premium_usd: number | null;
  exit_combined_premium_usd: number | null;
  orders: AlgoTradeOrderItem[];
  pnl_basis?: "actual_fills" | "estimated";
  gross_pnl_usd: number;
  fees_usd: number;
  net_pnl_usd: number;
  peak_pnl_usd: number | null;
  close_reason: string | null;
  exit_thresholds?: {
    stop_loss_usd: number;
    take_profit_usd: number;
    tp_enabled: boolean;
    protected_stop_usd: number | null;
  } | null;
  /** The algo's rules when this trade opened; null on older trades that predate the record. */
  entry_settings?: AlgoRules & Pick<AlgoStrategy, "entry_time_ist" | "exit_time_ist"> | null;
}

export type AlgoRules = Pick<AlgoStrategy,
  | "combined_stop_loss_usd" | "combined_sl_unit" | "combined_take_profit_usd" | "combined_tp_unit"
  | "trailing_sl_enabled" | "trailing_sl_activate_usd" | "trailing_activate_unit"
  | "trailing_sl_offset_usd" | "trailing_offset_unit" | "disable_tp_on_trailing"
  | "breakeven_enabled" | "move_sl_to_breakeven_usd" | "breakeven_unit" | "breakeven_buffer_usd">;

export interface AlgoPerformance {
  total_cycles: number;
  closed_cycles: number;
  wins: number;
  losses: number;
  win_rate_pct: number | null;
  total_net_pnl_usd: number;
}

export interface AlgoPayload {
  name: string;
  strategy_type: "btc_atm_straddle" | "xaut_atm_straddle";
  execution_mode: "paper" | "live";
  symbol: "BTC" | "XAUT";
  expiry_mode: "daily" | "next_day" | "weekly";
  call_moneyness?: string;
  put_moneyness?: string;
  entry_time_ist: string;
  exit_time_ist: string;
  exit_next_day: boolean;
  active_days: number[];
  lots_per_leg: number;
  sizing_mode?: "fixed" | "balanced" | "auto_pct";
  capital_allocation_pct?: number | null;
  margin_buffer_pct?: number;
  virtual_capital_usd?: number | null;
  capital_ceiling_usd?: number | null;
  max_total_lots?: number | null;
  max_sl_risk_pct?: number | null;
  clamp_to_bid_depth?: boolean;
  normalize_lots_enabled?: boolean;
  total_lots?: number | null;
  normalize_price_source?: "mark" | "bid";
  leverage: number;
  max_leverage_cap?: number | null;
  sideways_filter_enabled: boolean;
  max_spot_move_pct: number;
  prem_diff_filter_enabled?: boolean;
  max_prem_diff_pct?: number;
  prem_diff_scan_before_minutes?: number;
  prem_diff_enter_on_timeout?: boolean;
  prem_diff_price_source?: "mark" | "bid";
  combined_prem_filter_enabled?: boolean;
  min_combined_premium_usd: number;
  max_combined_premium_usd?: number | null;
  combined_stop_loss_usd: number;
  combined_sl_unit: "percent" | "points" | "usd";
  combined_take_profit_usd: number;
  combined_tp_unit: "percent" | "points" | "usd";
  trailing_sl_enabled: boolean;
  trailing_sl_activate_usd: number;
  trailing_activate_unit?: "usd" | "percent";
  trailing_sl_offset_usd: number;
  trailing_offset_unit?: "usd" | "percent";
  disable_tp_on_trailing?: boolean;
  breakeven_enabled: boolean;
  move_sl_to_breakeven_usd: number;
  breakeven_unit?: "usd" | "percent";
  breakeven_buffer_usd: number;
}

export interface AlgoCycleTimelineBar {
  time_ist: string;
  spot: number | null;
  call_price?: number;
  put_price?: number;
  combined_premium: number;
  pnl_usd: number;
  net_pnl_usd?: number;
  fees_usd?: number;
  sl_usd?: number | null;
  tp_usd?: number | null;
  recorded_exit?: boolean;
  sl_rule?: "recorded" | "hard_sl" | "take_profit" | "breakeven" | "trailing" | null;
  breakeven_superseded?: boolean;
}

export interface AlgoCycleTimelineResponse {
  cycle_id: number;
  symbol: "BTC" | "XAUT";
  resolution: string;
  initial_sl_usd?: number | null;
  bars: AlgoCycleTimelineBar[];
}

export async function getAlgoCycleTimeline(cycleId: number): Promise<AlgoCycleTimelineResponse> {
  return (await api.get<AlgoCycleTimelineResponse>(`/algos/cycles/${cycleId}/timeline`)).data;
}

export async function listAlgos(): Promise<{
  algos: AlgoStrategy[];
  cycles: AlgoTradeCycle[];
  main_chart: AlgoChartPoint[];
  performance: AlgoPerformance;
  logs: AlgoExecutionLog[];
}> {
  return (
    await api.get<{
      algos: AlgoStrategy[];
      cycles: AlgoTradeCycle[];
      main_chart: AlgoChartPoint[];
      performance: AlgoPerformance;
      logs: AlgoExecutionLog[];
    }>("/algos")
  ).data;
}

export async function createAlgo(payload: AlgoPayload): Promise<AlgoStrategy> {
  return (await api.post<AlgoStrategy>("/algos", payload)).data;
}

export async function updateAlgo(id: number, payload: AlgoPayload): Promise<AlgoStrategy> {
  return (await api.put<AlgoStrategy>(`/algos/${id}`, payload)).data;
}

export async function deleteAlgo(id: number): Promise<void> {
  await api.delete(`/algos/${id}`);
}

export async function renameAlgo(id: number, name: string): Promise<AlgoStrategy> {
  return (await api.patch<AlgoStrategy>(`/algos/${id}/name`, { name })).data;
}

export async function toggleAlgo(id: number): Promise<AlgoStrategy> {
  return (await api.post<AlgoStrategy>(`/algos/${id}/toggle`)).data;
}

export async function setAlgoMode(id: number, execution_mode: "paper" | "live"): Promise<AlgoStrategy> {
  return (await api.patch<AlgoStrategy>(`/algos/${id}/mode`, { execution_mode })).data;
}

export async function evaluateAlgoNow(id: number): Promise<{ algo: AlgoStrategy; evaluation: { status: string; message: string } }> {
  return (await api.post<{ algo: AlgoStrategy; evaluation: { status: string; message: string } }>(`/algos/${id}/evaluate`)).data;
}

export type EmergencyStopResult = {
  paused_count: number;
  paused: string[];
  cancelled: { id: number; symbol: string | null; side: string | null; size: number | null }[];
  closed: { symbol: string }[];
  positions_found: number;
  flatten: boolean;
  errors: string[];
};

export interface OptionPreviewLeg {
  product_id: number;
  symbol: string;
  strike_price: number;
  mark_price: number;
  best_bid: number | null;
  best_ask: number | null;
  bid_size: number | null;
  ask_size: number | null;
  mark_iv: number | null;
  delta: number | null;
  theta: number | null;
  vega: number | null;
  oi: number | null;
  volume: number | null;
  tick_size: number;
  contract_value: number;
  max_leverage?: number | null;
}

export interface OptionPreviewChainRow {
  strike: number;
  call: OptionPreviewLeg | null;
  put: OptionPreviewLeg | null;
}

export interface OptionsPreviewResponse {
  symbol: "BTC" | "XAUT";
  spot_usd: number | null;
  settlement_ist: string;
  contract_count: number;
  expiries: string[];
  active_expiry: string | null;
  atm: {
    expiry_date: string | null;
    strike: number | null;
    combined_mark_usd: number;
    combined_bid_usd: number;
    credit_100_lots_usd: number;
    est_fee_100_lots_usd: number;
    max_leverage_call?: number | null;
    max_leverage_put?: number | null;
    call: OptionPreviewLeg | null;
    put: OptionPreviewLeg | null;
  } | null;
  chain: OptionPreviewChainRow[];
  fetched_at_utc: string;
}

export async function getOptionsPreview(
  symbol: "BTC" | "XAUT" = "XAUT",
  expiry_mode: "daily" | "next_day" | "weekly" = "daily",
): Promise<OptionsPreviewResponse> {
  return (await api.get<OptionsPreviewResponse>("/algos/options-preview", { params: { symbol, expiry_mode } })).data;
}

export interface AvailableMarginResponse {
  configured: boolean;
  available_margin_usd: number | null;
  max_leverage_cap: number | null;
}

export async function getAvailableMargin(): Promise<AvailableMarginResponse> {
  return (await api.get<AvailableMarginResponse>("/algos/available-margin")).data;
}

/** Pause every algo and cancel resting orders that could open positions; `flatten` also closes all positions. */
export async function emergencyStop(flatten: boolean): Promise<EmergencyStopResult> {
  return (await api.post<EmergencyStopResult>("/algos/emergency-stop", { flatten })).data;
}


export async function closeAlgoCycle(id: number) {
  return (await api.post<{ algo: AlgoStrategy; cycle: AlgoTradeCycle; evaluation: { status: string; message: string } }>(
    `/algos/cycles/${id}/close`,
  )).data;
}

export async function updateAlgoProtection(id: number, trailing_sl_enabled: boolean, breakeven_enabled: boolean): Promise<AlgoStrategy> {
  return (await api.patch<AlgoStrategy>(`/algos/${id}/protection`, {trailing_sl_enabled, breakeven_enabled})).data;
}
