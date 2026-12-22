export type RunProgress = string | {processed:number; total:number; unit:string};
import { api } from "./axios";
import type { DayCoverageStatus } from "../components/ui/Calendar";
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
  prem_diff_filter_enabled?: boolean;
  max_prem_diff_pct?: number;
  prem_diff_scan_before_minutes?: number;
  prem_diff_enter_on_timeout?: boolean;
  lot_size: number;
  rebalance_on_imbalance?: boolean;
  fee_bps?: string;
  slippage_points?: string;
  breakeven_enabled?: boolean;
  breakeven_activation_usd?: string;
  breakeven_activation_unit?: "usd" | "percent";
  breakeven_buffer_usd?: string;
  trailing_sl_enabled?: boolean;
  trailing_activation_usd?: string;
  trailing_activation_unit?: "usd" | "percent";
  trailing_offset_usd?: string;
  trailing_offset_unit?: "usd" | "percent";
  disable_tp_on_trailing?: boolean;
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

export interface StraddleProtection {
  initial_sl_premium?: string;
  tp_target_premium?: string;
  protected_sl_premium?: string | null;
  initial_sl_usd?: number | null;
  take_profit_usd?: number | null;
  protected_sl_usd?: number | null;
  tp_enabled_at_exit?: boolean;
}

export interface StraddleTradeRow extends StraddleProtection {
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
  /** false when another user saved it: viewable, not deletable. */
  owned?: boolean;
  run_by?: { name: string; avatar_url?: string | null };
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
  progress?: RunProgress;
  error?: string;
  result?: StraddleReport | StraddleSummary;
}

export interface CompletenessReport {
  start_date: string | null;
  end_date: string | null;
  first_utc: string | null;
  last_utc: string | null;
  delta_ticks?: number;
  delta_index_1m_bars?: number;
  delta_option_1m_bars?: number;
  deribit_daily_ticks?: number;
  deribit_index_1m_bars?: number;
  days_deribit_ticks?: number;
  days_full_ticks?: number;
  days_hybrid?: number;
  days_candles_1m?: number;
  total_option_records?: number;
  total_index_bars?: number;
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

export async function listSavedBacktests(mode?: "manual", symbol?: "BTCUSD" | "XAUT") {
  return (await api.get<SavedBacktestItem[]>(
    "/backtests/saved",
    { params: { ...(mode ? { mode } : {}), ...(symbol ? { symbol } : {}) } },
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
  const p = { ...item.params };
  if (item.symbol === "XAUT") {
    p.entry_time = p.entry_time_ist;
    p.exit_time = p.exit_time_ist ?? "21:30 expiry";
    p.lot_size = p.lots_per_leg;
    p.stop_loss = { unit: p.sl_unit, value: p.sl_value };
    p.take_profit = { unit: p.tp_unit, value: p.tp_value };
  }
  const fmtThresh = (t: unknown) => {
    if (t && typeof t === "object" && "value" in t && "unit" in t) {
      const obj = t as { value: unknown; unit: unknown };
      return `${String(obj.value)}${obj.unit === "percent" ? "%" : obj.unit === "usd" ? " USD" : " pts"}`;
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

export interface StraddleDayTimelineResponse extends StraddleProtection {
  date: string;
  entry_ist: string;
  exit_ist: string;
  strike: string;
  spot_at_entry: string;
  spot_at_exit?: string;
  sl_lower_spot?: string;
  sl_upper_spot?: string;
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
  trailing_mode?: "peak" | "none";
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
