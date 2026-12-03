import { api } from "./axios";
import type { DayCoverageStatus } from "../components/forms/Calendar";
import type { Job } from "../types/trading";

export type PremiumUnit = "percent" | "points";

export interface PremiumThreshold {
  unit: PremiumUnit;
  value: string;
}

interface StraddleOptions {
  start_date: string;
  end_date: string;
  entry_time: string;
  exit_time: string | null;
  initial_capital_usd: string;
  weekdays: number[];
  stop_loss: PremiumThreshold;
  take_profit: PremiumThreshold;
}

export interface StraddleSummaryOptions extends StraddleOptions {
  lot_size: number;
  rebalance_on_imbalance?: boolean;
  fee_bps?: string;
  slippage_points?: string;
  breakeven_enabled?: boolean;
  breakeven_activation_usd?: string;
  breakeven_activation_unit?: "usd" | "percent" | "percent_sl";
  breakeven_buffer_usd?: string;
  trailing_sl_enabled?: boolean;
  trailing_activation_usd?: string;
  trailing_activation_unit?: "usd" | "percent" | "percent_sl";
  trailing_offset_usd?: string;
  trailing_offset_unit?: "usd" | "percent" | "percent_sl" | "step_sl";
  trailing_interval_pct?: string;
}

interface SessionCounts {
  traded_sessions: number;
  requested_sessions: number;
  initial_capital_usd?: number | string;
  ending_equity_usd?: number | string;
  coverage_skipped_dates?: string[];
  coverage_note?: string;
}

interface StraddleReport extends SessionCounts {
  report_id: number;
  return_pct: number;
  drawdown_pct: number;
}

export interface StraddleLegFill {
  observed_exit_price?: string;
  symbol: string;
  entry_ist: string;
  entry_price: string;
  exit_ist: string;
  exit_price: string;
  gross_pnl_inr?: string;
  return_pct?: string | null;
}

export interface StraddleTradeRow {
  spot_at_entry?: string;
  spot_at_exit?: string;
  sl_lower_spot?: string;
  sl_upper_spot?: string;
  commission_inr?: string;
  exit_reason?: "scheduled_exit" | "take_profit" | "stop_loss" | "breakeven_stop" | "trailing_stop_loss" | "premium_imbalance";
  strike?: string;
  cumulative_pnl_inr?: string;
  cumulative_net_pnl_inr?: string;
  holding_minutes?: number;
  date: string;
  ce: StraddleLegFill;
  pe: StraddleLegFill;
  combined_entry_price_usd?: string;
  gross_pnl_inr: string;
  costs_inr?: string;
  net_pnl_inr?: string;
  data_source?: "ticks" | "hybrid" | "candles_1m" | "deribit_ticks";
  return_pct?: string | null;
}

export interface StraddleEntryTotals {
  ce_usd: string;
  pe_usd: string;
  combined_usd: string;
  credit_usd: string;
}

export interface StraddleSummary extends SessionCounts {
  backtest_id?: string;
  inr_per_usd?: string;
  gross_pnl_inr: string;
  net_pnl_inr?: string;
  total_costs_inr?: string;
  total_commission_inr?: string;
  commission_fee_bps?: string;
  net_drawdown_inr?: string;
  fee_bps?: string;
  slippage_points?: string;
  return_pct?: string | null;
  gross_profit_inr: string;
  gross_loss_inr: string;
  max_drawdown_inr: string;
  capital_return_pct?: string;
  average_strike?: string;
  average_spot_at_entry_usd?: string;
  average_holding_minutes?: string;
  stop_loss_exits?: number;
  take_profit_exits?: number;
  breakeven_exits?: number;
  trailing_sl_exits?: number;
  scheduled_exits?: number;
  premium_imbalance_exits?: number;
  reentries?: number;
  sharpe_ratio?: number;
  max_consecutive_wins?: number;
  max_consecutive_losses?: number;
  data_sources?: { ticks: number; hybrid: number; candles_1m: number; deribit_ticks?: number };
  entry_price_totals?: StraddleEntryTotals;
  trades?: StraddleTradeRow[];
}

export interface SubmitBacktestResponse<T = unknown> extends Job {
  backtest_id?: string;
  cached?: boolean;
  status?: string;
  result?: T;
}

export interface SavedBacktestItem {
  backtest_id: string;
  mode: "manual" | "automation";
  title: string | null;
  symbol: string;
  net_pnl_usd: number | null;
  return_pct: number;
  drawdown_pct: number;
  trades_count: number;
  created_at: string;
  params: Record<string, unknown>;
}

export interface SavedBacktestDetail<T = unknown> {
  backtest_id: string;
  mode: "manual" | "automation";
  title: string | null;
  created_at: string;
  params: Record<string, unknown>;
  result: T;
}

interface StraddleJob {
  status: string;
  backtest_id?: string;
  progress?: string;
  error?: string;
  result?: StraddleReport | StraddleSummary;
}

export interface CompletenessReport {
  start_date: string | null;
  end_date: string | null;
  first_utc: string | null;
  last_utc: string | null;
  delta_ticks: number;
  delta_index_1m_bars: number;
  delta_option_1m_bars: number;
  deribit_daily_ticks?: number;
  deribit_index_1m_bars?: number;
  days_deribit_ticks?: number;
  days_full_ticks: number;
  days_hybrid: number;
  days_candles_1m: number;
  total_covered_days: number;
  total_real_option_ticks?: number;
  total_1m_bars?: number;
  deribit_ticks?: number;
  deribit_span?: [string | null, string | null];
  date_status: Record<string, DayCoverageStatus>;
}

export async function archiveCompleteness() {
  return (await api.get<CompletenessReport>("/backtests/completeness")).data;
}

export async function straddleDates() {
  return (await api.get<{ start_date: string | null; end_date: string | null }>(
    "/backtests/btc-atm-straddle/dates",
  )).data;
}

export async function straddleEntryReference(
  selection: Pick<StraddleOptions, "start_date" | "end_date" | "entry_time" | "weekdays">,
  signal?: AbortSignal,
) {
  return (await api.post<{ entry_ist: string; premium_points: string } | null>(
    "/backtests/btc-atm-straddle/entry-reference",
    selection,
    { signal },
  )).data;
}

export async function submitStraddleSummary(options: StraddleSummaryOptions, forceRerun = false) {
  return (await api.post<SubmitBacktestResponse<StraddleSummary>>(
    "/backtests/btc-atm-straddle/summary",
    options,
    { params: forceRerun ? { force_rerun: true } : undefined },
  )).data;
}

export async function straddleJob(jobId: string) {
  return (await api.get<StraddleJob>(`/backtests/jobs/${jobId}`)).data;
}

export interface DatePeriodPayload {
  label?: string;
  start_date: string;
  end_date: string;
}

export interface AutomationRow {
  run_id: number;
  period_label?: string;
  start_date?: string;
  end_date?: string;
  entry_ist: string;
  exit_ist?: string;
  exit_next_day?: boolean;
  weekday_group?: string;
  stop_usd?: number;
  take_usd?: number;
  stop_value?: number;
  take_value?: number;
  stop_unit?: PremiumUnit;
  take_unit?: PremiumUnit;
  lot_size?: number;
  requested?: number;
  trades?: number;
  win_rate?: number;
  gross_usd?: number;
  fees_usd?: number;
  net_usd?: number;
  net_inr?: number;
  ending_equity_usd?: number;
  capital_return?: number;
  drawdown_usd?: number;
  profit_factor?: number;
}

export type AutomationSort =
  | "run_id" | "period_label" | "time" | "weekday_group" | "thresholds" | "trades"
  | "win_rate" | "gross_usd" | "net_usd" | "ending_equity_usd" | "capital_return" | "drawdown_usd" | "profit_factor";

interface AutomationJob {
  status: string;
  backtest_id?: string;
  error?: string;
  progress?: {
    phase: string;
    completed?: number;
    total?: number;
    prepared?: number;
    prepare_total?: number;
    current?: AutomationRow;
  };
  result?: {
    backtest_id?: string;
    combinations: number;
    combinations_with_trades: number;
    top: AutomationRow[];
  };
}

export async function automationDates() {
  return (await api.get<{ start_date: string; end_date: string; data_end_utc: string }>(
    "/backtests/automation/dates",
  )).data;
}

export async function submitAutomation(options: Record<string, unknown>, forceRerun = false) {
  return (await api.post<SubmitBacktestResponse<AutomationJob["result"]>>(
    "/backtests/automation",
    options,
    { params: forceRerun ? { force_rerun: true } : undefined },
  )).data;
}

export async function listSavedBacktests(mode?: "manual" | "automation") {
  return (await api.get<SavedBacktestItem[]>(
    "/backtests/saved",
    { params: mode ? { mode } : undefined },
  )).data;
}

export async function getSavedBacktest<T = unknown>(backtestId: string) {
  return (await api.get<SavedBacktestDetail<T>>(`/backtests/saved/${encodeURIComponent(backtestId)}`)).data;
}

export async function deleteSavedBacktest(backtestId: string) {
  return (await api.delete<{ deleted: string }>(`/backtests/saved/${encodeURIComponent(backtestId)}`)).data;
}

export function compactBacktestId(backtestId: string): string {
  const parts = backtestId.split("-");
  if (parts.length <= 2) return backtestId;
  const prefix = parts[0];
  const last = parts[parts.length - 1];
  const prev = parts[parts.length - 2];
  // Preserve collision suffix like "-2" when present
  const tail = /^\d+$/.test(last) && parts.length >= 4 ? `${prev}-${last}` : last;
  return `${prefix}-${tail}`;
}

export function backtestConfigTooltip(item: SavedBacktestItem): string {
  const p = item.params ?? {};
  const fmtThresh = (t: unknown) => {
    if (t && typeof t === "object" && "value" in t && "unit" in t) {
      const obj = t as { value: unknown; unit: unknown };
      return `${String(obj.value)}${obj.unit === "percent" ? "%" : " pts"}`;
    }
    return t != null ? String(t) : "—";
  };
  const lines = [
    `ID: ${item.backtest_id}`,
    `Period: ${String(p.start_date ?? "—")} → ${String(p.end_date ?? "—")}`,
  ];
  if (p.entry_time || p.exit_time) {
    lines.push(`Hours (IST): ${String(p.entry_time ?? "—")} → ${String(p.exit_time ?? "—")}`);
  }
  if (p.stop_loss || p.take_profit) {
    lines.push(`SL / TP: ${fmtThresh(p.stop_loss)} / ${fmtThresh(p.take_profit)}`);
  }
  if (p.initial_capital_usd != null || p.lot_size != null) {
    lines.push(`Capital / Lots: $${String(p.initial_capital_usd ?? "—")} / ${String(p.lot_size ?? "—")} lots`);
  }
  if (p.fee_bps != null || p.slippage_points != null) {
    lines.push(`Costs: fee ${String(p.fee_bps ?? 0)} bps · slip ${String(p.slippage_points ?? 0)} pts`);
  }
  return lines.join("\n");
}

export async function automationJob(id: string) {
  return (await api.get<AutomationJob>(`/backtests/jobs/${id}`)).data;
}

export async function requestAutomationExport(
  batch: string,
  kind: "zip" | "xlsx",
  runId?: number,
) {
  return (await api.post<{ job_id?: string; url?: string }>(
    `/backtests/automation/${batch}/export`,
    null,
    { params: { kind, run_id: runId } },
  )).data;
}

export async function previewAutomation(grid: Record<string, unknown>) {
  return (await api.post<{ entry_slots: number; exit_slots: number; time_pairs: number; periods?: number; configurations: number }>(
    "/backtests/automation/preview",
    grid,
  )).data;
}

export async function automationRuns(
  id: string, offset: number, limit: number, sort: AutomationSort, direction: "asc" | "desc",
) {
  return (await api.get<{ total: number; rows: AutomationRow[] }>(
    `/backtests/automation/${id}/runs`,
    { params: { offset, limit, sort, direction } },
  )).data;
}

export interface OptionBuyingRequest {
  start_date: string;
  end_date: string;
  weekdays: number[];
  after_time: string;
  min_premium_usd: number;
  max_premium_usd: number;
  min_multiplier: number;
  lot_size: number;
  option_type: "both" | "call" | "put";
}

export interface OptionBuyingTrade {
  trade_date: string;
  expiry_date: string;
  symbol: string;
  option_type: "call" | "put" | "unknown";
  entry_time_ist: string | null;
  entry_price_usd: number;
  peak_price_usd: number;
  peak_time_ist: string | null;
  exit_price_usd: number;
  peak_multiple: number;
  hit_target: boolean;
  cost_usd: number;
  target_exit_pnl_usd: number;
  peak_pnl_usd: number;
  btc_entry_usd: number | null;
  btc_peak_usd: number | null;
  btc_move_pts: number | null;
  btc_move_pct: number | null;
  move_reason: string;
  source: string;
}

export interface OptionBuyingResponse {
  summary: {
    days_scanned: number;
    days_with_signals: number;
    total_qualifying_contracts: number;
    target_hits_count: number;
    hit_rate_pct: number;
    best_multiple: number;
    avg_peak_multiple: number;
    total_cost_usd: number;
    target_exit_net_pnl_usd: number;
    peak_net_pnl_usd: number;
  };
  trades: OptionBuyingTrade[];
}

export async function runOptionBuyingBacktest(payload: OptionBuyingRequest) {
  return (await api.post<OptionBuyingResponse>("/backtests/option-buying", payload)).data;
}

export interface MonteCarloResponse {
  simulations: number;
  seed: number;
  trades_per_path: number;
  initial_capital_usd: number;
  depletion_probability_pct: number;
  equity_percentiles: { p5: number; p25: number; p50: number; p75: number; p95: number };
  return_pct_percentiles: { p5: number; p25: number; p50: number; p75: number; p95: number };
  max_drawdown_pct_percentiles: { p5: number; p50: number; p95: number };
  histogram: Array<{ range_label: string; count: number }>;
  sample_paths: number[][];
  assumptions: string;
}

export interface WalkForwardResponse {
  folds: Array<{
    fold: number;
    is_trades: number;
    oos_trades: number;
    is_return_pct: number;
    oos_return_pct: number;
    is_win_rate_pct: number;
    oos_win_rate_pct: number;
    is_sharpe: number;
    oos_sharpe: number;
  }>;
  avg_is_return_pct: number;
  avg_oos_return_pct: number;
  oos_efficiency_ratio: number;
  positive_oos_folds: number;
}

export interface ParameterHeatmapResponse {
  x_axis: string;
  y_axis: string;
  metric: string;
  x_values: string[];
  y_values: string[];
  cells: Array<{ x: string; y: string; value: number | null; count: number }>;
}

export async function runMonteCarlo(payload: { backtest_id: string; simulations: number; seed: number }) {
  return (await api.post<MonteCarloResponse>("/backtests/monte-carlo", payload)).data;
}

export async function runWalkForward(payload: { backtest_id: string; folds: number; in_sample_ratio: number }) {
  return (await api.post<WalkForwardResponse>("/backtests/walk-forward", payload)).data;
}

export async function getAutomationHeatmap(
  batchId: string,
  params: { x_axis: string; y_axis: string; metric: string },
) {
  return (await api.get<ParameterHeatmapResponse>(`/backtests/automation/${batchId}/heatmap`, { params })).data;
}

export interface StraddleTimelineInterval {
  time_ist: string;
  btc_spot: string | null;
  sl_spot: string | null;
  sl_lower_spot?: string | null;
  sl_upper_spot?: string | null;
  call_price: string;
  put_price: string;
  combined_price: string;
  sl_premium: string;
  sl_remaining_pct: string | null;
  trail_step: number;
  sl_floor_inr?: string | null;
  commission_inr?: string | null;
  gross_pnl_inr: string | null;
  net_pnl_inr?: string | null;
  return_pct: string | null;
  net_return_pct?: string | null;
  locked_floor_inr?: string | null;
  status:
    | "entry"
    | "open"
    | "breakeven"
    | "trailing"
    | "scheduled_exit"
    | "take_profit"
    | "stop_loss"
    | "breakeven_stop"
    | "trailing_stop_loss"
    | "premium_imbalance";
}

export interface StraddleDayTimelineResponse {
  date: string;
  entry_ist: string;
  exit_ist: string;
  strike: string;
  spot_at_entry: string;
  spot_at_exit?: string;
  sl_lower_spot?: string;
  sl_upper_spot?: string;
  initial_sl_premium?: string;
  tp_target_premium?: string;
  call_symbol: string;
  put_symbol: string;
  call_entry: string;
  put_entry: string;
  combined_entry: string;
  call_exit?: string;
  put_exit?: string;
  combined_exit?: string;
  exit_reason: string;
  data_source: string;
  holding_minutes: number;
  gross_pnl_inr: string;
  net_pnl_inr?: string | null;
  commission_inr?: string;
  commission_fee_bps?: string;
  return_pct: string | null;
  inr_per_usd: string;
  has_costs: boolean;
  trailing_mode?: "step_sl" | "peak" | "none";
  interval_minutes: number;
  intervals: StraddleTimelineInterval[];
}

export interface StraddleDayTimelineRequest extends Omit<StraddleSummaryOptions, "start_date" | "end_date" | "weekdays"> {
  date: string;
  backtest_id?: string;
  entry_ist?: string;
}

export async function fetchStraddleDayTimeline(
  payload: StraddleDayTimelineRequest,
  signal?: AbortSignal,
) {
  return (await api.post<StraddleDayTimelineResponse>("/backtests/btc-atm-straddle/day-timeline", payload, { signal })).data;
}
