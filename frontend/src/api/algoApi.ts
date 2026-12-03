import { api } from "./axios";

export interface AlgoStrategy {
  id: number;
  name: string;
  strategy_type: "btc_atm_straddle";
  is_active: boolean;
  execution_mode: "paper" | "live";
  symbol: "BTC";
  expiry_mode: "daily" | "next_day" | "weekly";
  entry_time_ist: string;
  exit_time_ist: string;
  exit_next_day: boolean;
  active_days: number[];
  lots_per_leg: number;
  leverage: number;
  margin_mode: "portfolio" | "cross" | "isolated";
  sideways_filter_enabled: boolean;
  max_spot_move_pct: number;
  min_combined_premium_usd: number;
  combined_stop_loss_usd: number;
  combined_sl_unit: "percent" | "points" | "usd";
  combined_take_profit_usd: number;
  combined_tp_unit: "percent" | "points" | "usd";
  trailing_sl_enabled: boolean;
  trailing_sl_activate_usd: number;
  trailing_activate_unit?: "usd" | "percent" | "percent_sl";
  trailing_sl_offset_usd: number;
  trailing_offset_unit?: "usd" | "percent" | "percent_sl";
  breakeven_enabled: boolean;
  move_sl_to_breakeven_usd: number;
  breakeven_unit?: "usd" | "percent" | "percent_sl";
  breakeven_buffer_usd: number;
  trailing_peak_pnl_usd: number | null;
  trailing_floor_pnl_usd: number | null;
  last_entered_date_ist: string | null;
  last_run_at: string | null;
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
  cycle_id: number;
  algo_id: number;
  algo_name: string;
  time: string;
  pnl_usd: number;
  cumulative_pnl_usd: number;
  status: string;
}

export interface AlgoExecutionLog {
  id: number;
  algo_id: number;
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
  mode: string;
  status: string;
  leverage: number;
  margin_mode: string;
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
  entry_combined_premium_usd: number | null;
  exit_combined_premium_usd: number | null;
  orders: AlgoTradeOrderItem[];
  gross_pnl_usd: number;
  fees_usd: number;
  net_pnl_usd: number;
  peak_pnl_usd: number | null;
  close_reason: string | null;
}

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
  strategy_type: "btc_atm_straddle";
  execution_mode: "paper" | "live";
  symbol: "BTC";
  expiry_mode: "daily" | "next_day" | "weekly";
  entry_time_ist: string;
  exit_time_ist: string;
  exit_next_day: boolean;
  active_days: number[];
  lots_per_leg: number;
  leverage: number;
  margin_mode: "portfolio" | "cross" | "isolated";
  sideways_filter_enabled: boolean;
  max_spot_move_pct: number;
  min_combined_premium_usd: number;
  combined_stop_loss_usd: number;
  combined_sl_unit: "percent" | "points" | "usd";
  combined_take_profit_usd: number;
  combined_tp_unit: "percent" | "points" | "usd";
  trailing_sl_enabled: boolean;
  trailing_sl_activate_usd: number;
  trailing_activate_unit?: "usd" | "percent" | "percent_sl";
  trailing_sl_offset_usd: number;
  trailing_offset_unit?: "usd" | "percent" | "percent_sl";
  breakeven_enabled: boolean;
  move_sl_to_breakeven_usd: number;
  breakeven_unit?: "usd" | "percent" | "percent_sl";
  breakeven_buffer_usd: number;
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

export async function toggleAlgo(id: number): Promise<AlgoStrategy> {
  return (await api.post<AlgoStrategy>(`/algos/${id}/toggle`)).data;
}

export async function setAlgoMode(id: number, execution_mode: "paper" | "live"): Promise<AlgoStrategy> {
  return (await api.patch<AlgoStrategy>(`/algos/${id}/mode`, { execution_mode })).data;
}

export async function evaluateAlgoNow(id: number): Promise<{ algo: AlgoStrategy; evaluation: { status: string; message: string } }> {
  return (await api.post<{ algo: AlgoStrategy; evaluation: { status: string; message: string } }>(`/algos/${id}/evaluate`)).data;
}

export async function deleteAlgo(id: number): Promise<{ deleted: number }> {
  return (await api.delete<{ deleted: number }>(`/algos/${id}`)).data;
}

export async function emergencyStopAlgos(): Promise<{ paused_count: number }> {
  return (await api.post<{ paused_count: number }>("/algos/emergency-stop")).data;
}
