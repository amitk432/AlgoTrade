import type { PremiumThreshold } from "./api/backtestApi";

export type PortfolioTab = "overview" | "active" | "history";

export interface ReplaySeed {
  start_date: string;
  end_date: string;
  entry_time: string;
  exit_time: string;
  lot_size: number;
  initial_capital_usd: string;
  stop_loss: PremiumThreshold;
  take_profit: PremiumThreshold;
  fee_bps?: string;
  slippage_points?: string;
  weekdays?: number[];
}
