import { api } from "./axios";
import type { UserProfile } from "./authApi";
import type { LivePosition } from "./portfolioApi";

export interface DashboardSummary {
  profile: UserProfile;
  delta_active: boolean;
  delta_error: string | null;
  account_snapshot: {
    total_balance_usd: number | null;
    available_balance_usd: number | null;
    blocked_margin_usd: number | null;
    unrealized_pnl_usd: number;
    open_positions_count: number;
    xaut_spot_usd: number | null;
  };
  active_positions: LivePosition[];
  sideways_market: {
    btc_spot_usd: number | null;
    recent_move_pct: number;
    is_sideways: boolean;
    atm_strike: number | null;
    atm_straddle_mark_usd: number | null;
    samples: number;
  };
  trade_stats: {
    total_saved_trades: number;
    sampled_trades: number;
    wins: number;
    losses: number;
    win_rate_pct: number | null;
    gross_pnl_usd: number;
    fees_usd: number;
    net_pnl_usd: number;
    recent_trades: Array<{
      symbol: string;
      contract_type: string;
      side: string;
      size: number;
      fill_price: number | null;
      gross_pnl_usd: number | null;
      fees_usd: number | null;
      net_pnl_usd: number | null;
      trade_date_ist: string | null;
    }>;
  };
  algo_summary: {
    total_algos: number;
    active_algos: number;
    trailing_sl_active: boolean;
    active_list: Array<{
      id: number;
      name: string;
      execution_mode: string;
      entry_time_ist: string;
      exit_time_ist: string;
      trailing_sl_enabled: boolean;
      trailing_peak_pnl_usd: number | null;
      trailing_floor_pnl_usd: number | null;
      last_status: string | null;
    }>;
  };
  backtests_count: number;
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  return (await api.get<DashboardSummary>("/dashboard/summary")).data;
}

export interface MarketTicker {
  btc_spot_usd: number | null;
  xaut_spot_usd: number | null;
  at: string;
}

/** Public spot prices for the header market strip (shared server cache; no account data). */
export async function getMarketTicker(): Promise<MarketTicker> {
  return (await api.get<MarketTicker>("/dashboard/ticker")).data;
}
