import { api } from "./axios";
import type { Job } from "../types/trading";

export type PremiumUnit = "percent" | "points";

interface PremiumThreshold {
  unit: PremiumUnit;
  value: string;
}

interface StraddleOptions {
  start_date: string;
  end_date: string;
  entry_time: string;
  exit_time: string | null;
  stop_loss: PremiumThreshold;
  take_profit: PremiumThreshold;
}

interface StraddleSummaryOptions {
  max_exit_usd: string | null;
  exit_time?: string | null;
  start_date: string;
  end_date: string;
  entry_time: string;
  lot_size: number;
  stop_loss_points: string;
  take_profit_points: string;
}

interface SessionCounts {
  traded_sessions: number;
  requested_sessions: number;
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
  exit_reason?: "scheduled_exit" | "take_profit" | "stop_loss";
  strike?: string;
  cumulative_pnl_inr?: string;
  holding_minutes?: number;
  date: string;
  ce: StraddleLegFill;
  pe: StraddleLegFill;
  combined_entry_price_usd?: string;
  gross_pnl_inr: string;
  return_pct?: string | null;
}

export interface StraddleEntryTotals {
  ce_usd: string;
  pe_usd: string;
  combined_usd: string;
  credit_usd: string;
}

export interface StraddleSummary extends SessionCounts {
  inr_per_usd?: string;
  gross_pnl_inr: string;
  return_pct?: string | null;
  gross_profit_inr: string;
  gross_loss_inr: string;
  max_drawdown_inr: string;
  entry_price_totals?: StraddleEntryTotals;
  trades?: StraddleTradeRow[];
}

interface StraddleJob {
  status: string;
  error?: string;
  result?: StraddleReport | StraddleSummary;
}

export async function submitStraddle(options: StraddleOptions) {
  return (await api.post<Job>("/backtests/btc-atm-straddle", options)).data;
}

export async function submitStraddleSummary(options: StraddleSummaryOptions) {
  return (await api.post<Job>("/backtests/btc-atm-straddle/summary", options))
    .data;
}

export async function straddleJob(jobId: string) {
  return (await api.get<StraddleJob>(`/backtests/jobs/${jobId}`)).data;
}

export async function submit(
  strategy_id: number,
  symbol: string,
  start: number,
  end: number,
) {
  return (
    await api.post<Job>("/backtests", null, {
      params: { strategy_id, symbol, start, end },
    })
  ).data;
}

export interface SweepResult {
  max_exit_usd?: string | null;
  lot_size: number;
  stop_loss_points: string;
  take_profit_points: string;
  step: number;
  start_date: string;
  end_date: string;
  first_traded_date: string;
  last_traded_date: string;
  traded_dates: number;
  combinations: number;
  combinations_with_trades: number;
  top: {
    entry_ist: string;
    scheduled_exit_ist: string;
    trades: number;
    wins: number;
    gross_usd: string;
    gross_inr: string;
    average_usd: string;
  }[];
}

export async function submitStraddleSweep(
  options: Record<string, FormDataEntryValue>,
) {
  return (
    await api.post<Job>("/backtests/btc-atm-straddle/sweep", {
      ...options,
      max_exit_usd: options.max_exit_usd || null,
    })
  ).data;
}

export async function straddleSweepJob(id: string) {
  return (
    await api.get<{
      status: string;
      progress?: string;
      error?: string;
      result?: SweepResult;
    }>(`/backtests/jobs/${id}`)
  ).data;
}

export async function exportStraddleSweep(id: string) {
  return (
    await api.get<Blob>(`/backtests/jobs/${id}/sweep-export`, {
      responseType: "blob",
    })
  ).data;
}
