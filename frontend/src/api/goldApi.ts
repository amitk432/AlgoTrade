import type { RunProgress } from "./backtestApi";
import { api } from "./axios";
import type { OptionsPreviewResponse } from "./algoApi";

export interface GoldInstrument {
  symbol: string;
  version: string | null;
  problems: string[];
  spec: Record<string, string | number | boolean> | null;
}

export type GoldMetrics = Record<
  string,
  number | string | null | Record<string, number> | string[] | undefined
>;

export interface GoldTemplateParam {
  min: number;
  max: number;
  default: number;
}

export interface GoldTemplate {
  name: string;
  title: string;
  description: string;
  params: Record<string, GoldTemplateParam>;
}

export interface GoldBacktestMeta {
  symbol: string;
  snapshot_id: string | null;
  start_date: string | null;
  end_date: string | null;
  verified_days: number;
  total_days: number;
  timeframes: number[];
  instrument: GoldInstrument | null;
  templates: GoldTemplate[];
}

export type GoldDirection = "both" | "long" | "short";
export type GoldSizingMode = "risk_pct" | "notional_pct" | "fixed_contracts";
export type GoldStopKind = "none" | "atr" | "pct" | "usd";
export type GoldTrailingKind = "none" | "atr" | "pct";
export type GoldSessionPreset = "all" | "london" | "ny" | "london_ny" | "asia";
export type GoldFundingMode = "estimated" | "none";

export interface GoldBacktestRequest {
  title?: string | null;
  symbol?: string;
  template: string;
  params: Record<string, number>;
  direction: GoldDirection;
  signal_tf_min: number;
  confirm_tf_min?: number | null;
  confirm_ema?: number;
  start_date: string;
  end_date: string;
  capital_usd: number;
  leverage: number;
  sizing_mode: GoldSizingMode;
  sizing_value: number;
  stop_kind: GoldStopKind;
  stop_value: number;
  target_kind: GoldStopKind;
  target_value: number;
  trailing_kind: GoldTrailingKind;
  trailing_value: number;
  trailing_activate_r: number;
  breakeven_r?: number | null;
  max_hold_bars?: number | null;
  session_preset: GoldSessionPreset;
  weekdays: number[];
  half_spread_ticks: number;
  slippage_ticks: number;
  fee_multiplier: number;
  funding: GoldFundingMode;
  save_run?: boolean;
}

export interface GoldBacktestSummary {
  trades: number;
  net_pnl_usd: number | null;
  total_return_pct: number | null;
  cagr_pct: number | null;
  sharpe: number | null;
  sortino: number | null;
  max_drawdown_pct: number | null;
  calmar: number | null;
  longest_underwater_hours: number | null;
  win_rate_pct: number | null;
  profit_factor: number | null;
  expectancy_usd: number | null;
  avg_win_usd: number | null;
  avg_loss_usd: number | null;
  fees_usd: number | null;
  funding_usd: number | null;
  gross_pnl_usd: number | null;
  exposure_pct: number | null;
  avg_bars_held: number | null;
  ambiguous_exits: number;
  liquidations: number;
  days: number;
  daily_returns_mean: number | null;
  daily_returns_std: number | null;
  exit_reasons: Record<string, number>;
  skips: Record<string, number>;
  warnings: string[];
  fidelity?: string | null;
  engine?: string | null;
}

export interface GoldBacktestTrade {
  direction: 1 | -1;
  qty: number;
  entry_time: number;
  exit_time: number;
  entry_price: number;
  exit_price: number;
  stop_price?: number | null;
  target_price?: number | null;
  gross_usd: number;
  fees_usd: number;
  funding_usd: number;
  net_usd: number;
  reason: string;
  mae_usd: number;
  mfe_usd: number;
  bars_held: number;
  ambiguous: boolean;
}

export interface GoldRegimeRow {
  regime: string;
  trades: number;
  win_rate_pct: number | null;
  net_pnl_usd: number | null;
  avg_net_usd: number | null;
}

export interface GoldBacktestResponse {
  backtest_id: string | null;
  title: string;
  created_at: string;
  symbol: string;
  snapshot_id: string | null;
  start_date: string;
  end_date: string;
  spec: Record<string, unknown>;
  spec_hash: string;
  instrument: GoldInstrument | null;
  summary: GoldBacktestSummary;
  /** Absent on runs saved before regime analysis existed. */
  regimes?: GoldRegimeRow[];
  equity_curve: { time: number; equity_usd: number }[];
  daily_equity: { date: string; equity_usd: number }[];
  trades: GoldBacktestTrade[];
}

export interface SavedGoldBacktestSummary {
  backtest_id: string;
  title: string;
  created_at: string;
  symbol: string;
  start_date: string;
  end_date: string;
  spec: Record<string, unknown>;
  spec_hash: string;
  summary: GoldBacktestSummary;
  /** false when another user saved it: viewable, not deletable. */
  owned?: boolean;
  run_by?: { name: string; avatar_url?: string | null };
}

export interface PaperState {
  updated_at: number;
  closed_trades: number;
  equity_usd: number;
  data_age_s: number | null;
  open_position: {
    direction: number;
    qty: number;
    entry_price: string;
    unrealized_usd: number;
  } | null;
  metrics: GoldMetrics;
  warnings: string[];
}

export interface GoldOptionsStraddleRequest {
  start_date: string;
  end_date: string;
  entry_time_ist: string;
  exit_time_ist: string | null;
  exit_next_day: boolean;
  weekdays: number[];
  lots_per_leg: number;
  initial_capital_usd: number;
  sideways_filter_enabled: boolean;
  max_spot_move_pct: number;
  sl_value: number;
  sl_unit: "percent" | "points" | "usd";
  tp_value: number;
  tp_unit: "percent" | "points" | "usd";
  breakeven_enabled: boolean;
  breakeven_activation_usd: number;
  breakeven_activation_unit: "usd" | "percent";
  breakeven_buffer_usd: number;
  trailing_sl_enabled: boolean;
  trailing_activation_usd: number;
  trailing_activation_unit: "usd" | "percent";
  trailing_offset_usd: number;
  trailing_offset_unit: "usd" | "percent";
  disable_tp_on_trailing?: boolean;
  fee_bps: number;
  slippage_points: number;
}

export interface GoldOptionsStraddleTimelineBar {
  time_ist: string;
  btc_spot: number | null;
  call_price: number;
  put_price: number;
  combined_premium: number;
  pnl_usd: number;
  net_pnl_usd?: number;
  fees_usd?: number;
  sl_usd?: number | null;
  sl_rule?: "hard_sl" | "take_profit" | "breakeven" | "trailing" | null;
  status: string;
}

export interface GoldOptionsStraddleTrade {
  date: string;
  strike: string;
  spot_at_entry: string;
  spot_at_exit: string;
  holding_minutes: number;
  exit_reason: string;
  ce: { symbol: string; entry_ist: string; entry_price: string; exit_ist: string; exit_price: string };
  pe: { symbol: string; entry_ist: string; entry_price: string; exit_ist: string; exit_price: string };
  combined_entry_price_usd: string;
  initial_sl_usd?: number | null;
  take_profit_usd?: number | null;
  protected_sl_usd?: number | null;
  tp_enabled_at_exit?: boolean;
  gross_pnl_usd: string;
  costs_usd: string;
  net_pnl_usd: string;
  gross_pnl_inr: string;
  net_pnl_inr: string;
  return_pct: string;
  pricing_source?: "delta_api" | "bs_simulated";
  cumulative_net_pnl_usd?: string;
  cumulative_pnl_inr?: string;
  timeline?: GoldOptionsStraddleTimelineBar[];
}

export interface GoldOptionsStraddleResponse {
  timeline_storage?: "daily";
  backtest_id?: string;
  symbol: "XAUT";
  resolution: string;
  settlement_ist: string;
  requested_sessions: number;
  traded_sessions: number;
  real_sessions?: number;
  simulated_sessions?: number;
  skipped_sessions: number;
  skipped_dates: Array<{ date: string; reason: string }>;
  initial_capital_usd: number;
  ending_equity_usd: number;
  capital_return_pct: string;
  gross_pnl_usd: string;
  net_pnl_usd: string;
  gross_pnl_inr: string;
  net_pnl_inr: string;
  max_drawdown_usd: string;
  win_rate_pct: number | null;
  wins: number;
  losses: number;
  sharpe_ratio: number | null;
  exit_counts: Record<string, number>;
  equity_curve: Array<{ date: string; pnl_usd: number; cumulative_pnl_usd: number; equity_usd: number }>;
  trades: GoldOptionsStraddleTrade[];
}

export interface GoldOptionsStraddleDates {
  symbol: "XAUT";
  start_date: string;
  min_date?: string;
  options_min_date?: string;
  end_date: string;
  settlement_ist: string;
  live_contracts: number;
  spot_usd: number | null;
}

export const goldBacktestMeta = async (symbol = "XAUTUSD") =>
  (await api.get<GoldBacktestMeta>("/gold/backtest/dates", { params: { symbol } })).data;
export const runGoldBacktest = async (payload: GoldBacktestRequest, onProgress: (progress: RunProgress) => void) =>
  runGoldJob<GoldBacktestResponse>("/gold/backtest", payload, onProgress);

export interface GoldMtfRow {
  timeframe_min: number;
  confirm_tf_min: number | null;
  backtest_id: string | null;
  trades: number;
  win_rate_pct: number | null;
  profit_factor: number | null;
  net_pnl_usd: number | null;
  total_return_pct: number | null;
  max_drawdown_pct: number | null;
  sharpe: number | null;
  fees_usd: number | null;
  funding_usd: number | null;
  expectancy_usd: number | null;
  skips: Record<string, number>;
}

export interface GoldMtfResponse {
  symbol: string;
  template: string;
  params: Record<string, number>;
  start_date: string;
  end_date: string;
  results: GoldMtfRow[];
}

export const runGoldMtfBacktest = async (payload: GoldBacktestRequest & { timeframes: number[] }) =>
  (await api.post<GoldMtfResponse>("/gold/backtest/mtf", payload)).data;

export interface GoldFiboSplitRequest {
  symbol?: string;
  start_date: string;
  end_date: string;
  timeframes: number[];
  lookback: number;
  level_1: number;
  level_2: number;
  sl_buffer_pct: number;
  min_swing_pct: number;
  direction: GoldDirection;
  capital_usd: number;
  leverage: number;
  risk_pct: number;
  pending_expire_bars: number;
  slippage_ticks: number;
  fee_multiplier: number;
  maker_entry: boolean;
}

export interface GoldFiboSplitTfResult {
  tf_min: number;
  lookback: number;
  level_1: number;
  level_2: number;
  sl_buffer_pct: number;
  capital_usd: number;
  final_equity_usd: number;
  risk_pct: number;
  leverage: number;
  theoretical_rr: { leg_1: number; leg_2: number; blended: number };
  summary: {
    setups_placed: number;
    trades: number;
    leg_1_fills: number;
    leg_2_fills: number;
    wins: number;
    losses: number;
    win_rate_pct: number | null;
    profit_factor: number | null;
    gross_pnl_usd: number;
    fees_usd: number;
    net_pnl_usd: number;
    total_return_pct: number;
    max_drawdown_pct: number;
    avg_win_usd: number | null;
    avg_loss_usd: number | null;
    ambiguous_exits: number;
    skips: Record<string, number>;
  };
  equity_curve: Array<{ time: number; equity_usd: number }>;
  trades: Array<{
    direction: "long" | "short";
    leg: number;
    tf_min: number;
    qty: number;
    entry_time: number;
    entry_price: number;
    exit_time: number;
    exit_price: number;
    stop_price: number;
    target_price: number;
    swing_high: number;
    swing_low: number;
    gross_usd: number;
    fees_usd: number;
    net_usd: number;
    reason: string;
    ambiguous: boolean;
  }>;
  bars_scanned: number;
  last_timestamp_utc: string | null;
}

export interface GoldFiboSplitResponse {
  symbol: string;
  snapshot_id: string;
  start_date: string;
  end_date: string;
  config: GoldFiboSplitRequest;
  results: GoldFiboSplitTfResult[];
}

export const runGoldFiboSplit = async (payload: GoldFiboSplitRequest) =>
  (await api.post<GoldFiboSplitResponse>("/gold/backtest/fibo-split", payload)).data;
export const listGoldBacktests = async () =>
  (await api.get<SavedGoldBacktestSummary[]>("/gold/backtests")).data;
export const getGoldBacktest = async (backtestId: string) =>
  (await api.get<GoldBacktestResponse>(`/gold/backtests/${encodeURIComponent(backtestId)}`)).data;
export const deleteGoldBacktest = async (backtestId: string) =>
  (await api.delete<{ deleted: string }>(`/gold/backtests/${encodeURIComponent(backtestId)}`)).data;

export const getGoldOptionsStraddleDates = async () =>
  (await api.get<GoldOptionsStraddleDates>("/gold/options/straddle-dates")).data;
export const getGoldOptionsChain = async (expiry_mode: "daily" | "next_day" | "weekly" = "daily") =>
  (await api.get<OptionsPreviewResponse>("/gold/options/chain", { params: { expiry_mode } })).data;
export async function submitGoldOptions(payload: GoldOptionsStraddleRequest) {
  const { data } = await api.post<GoldOptionsStraddleResponse | { job_id: string }>(
    "/gold/options/straddle-backtest", payload, {headers:{Prefer:"respond-async"}},
  );
  if ("job_id" in data) return { job_id: data.job_id, backtest_id: undefined, result: undefined, cached: false };
  return { job_id: "", backtest_id: data.backtest_id, result: data, cached: false };
}

export async function goldOptionsJob(jobId: string) {
  return (await api.get<{ status: string; progress?: RunProgress; error?: string; result?: GoldOptionsStraddleResponse }>(
    `/backtests/jobs/${encodeURIComponent(jobId)}`,
  )).data;
}

async function runGoldJob<T extends object>(path: string, payload: unknown, onProgress: (progress: RunProgress) => void): Promise<T> {
  const { data } = await api.post<T | { job_id: string }>(path, payload, {headers:{Prefer:"respond-async"}});
  if (!("job_id" in data)) return data;
  const deadline = Date.now() + 60 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const { data: job } = await api.get<{ status: string; progress?: RunProgress; error?: string; result?: T }>(
      `/backtests/jobs/${encodeURIComponent(data.job_id)}`,
    );
    if (job.progress) onProgress(job.progress);
    if (job.status === "SUCCESS" && job.result) return job.result;
    if (job.status === "FAILURE" || job.status === "REVOKED") {
      throw new Error(job.error || "Gold backtest failed. Try a shorter period.");
    }
  }
  throw new Error("Still waiting for the backtest. Check Saved runs later.");
}

export async function getGoldTimeline(code: string, day: string, signal: AbortSignal) {
  return (await api.get<GoldOptionsStraddleTimelineBar[]>(
    `/gold/options/${encodeURIComponent(code)}/timeline/${encodeURIComponent(day)}`, { signal },
  )).data;
}


export const refreshGoldArchive = (onProgress: (progress: RunProgress) => void) =>
  runGoldJob<{snapshot_id:string}>("/gold/backtest/refresh", {}, onProgress);
