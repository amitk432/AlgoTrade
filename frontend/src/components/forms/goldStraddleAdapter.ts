// Reshapes a Gold (XAUT) options straddle result into the BTC straddle shapes, so the Gold page reuses
// the BTC page's analytics, trade log and process view. Type-only imports: unit-testable under plain Node.
import type {
  StraddleDayTimelineResponse,
  StraddleSummary,
  StraddleTimelineInterval,
  StraddleTradeRow,
} from "../../api/backtestApi";
import type { GoldOptionsStraddleResponse, GoldOptionsStraddleTrade } from "../../api/goldApi";

const XAUT_PER_LOT = 0.001;
const money = (v: number) => v.toFixed(2);

export interface GoldRunInputs {
  lots: number;
  feeBps: number;
  slippagePoints: number;
}

export function goldTradeRow(t: GoldOptionsStraddleTrade, inrPerUsd: number): StraddleTradeRow {
  return {
    date: t.date,
    strike: t.strike,
    spot_at_entry: t.spot_at_entry,
    spot_at_exit: t.spot_at_exit,
    holding_minutes: t.holding_minutes,
    exit_reason: t.exit_reason as StraddleTradeRow["exit_reason"],
    ce: { ...t.ce },
    pe: { ...t.pe },
    combined_entry_price_usd: t.combined_entry_price_usd,
    initial_sl_usd: t.initial_sl_usd,
    take_profit_usd: t.take_profit_usd,
    protected_sl_usd: t.protected_sl_usd,
    tp_enabled_at_exit: t.tp_enabled_at_exit,
    gross_pnl_inr: t.gross_pnl_inr ?? money(Number(t.gross_pnl_usd) * inrPerUsd),
    net_pnl_inr: t.net_pnl_inr ?? money(Number(t.net_pnl_usd) * inrPerUsd),
    costs_inr: money(Number(t.costs_usd) * inrPerUsd),
    commission_inr: money(Number(t.costs_usd) * inrPerUsd),
    return_pct: t.return_pct,
  };
}

function streaks(nets: number[]) {
  let wins = 0, losses = 0, w = 0, l = 0;
  for (const n of nets) {
    w = n > 0 ? w + 1 : 0;
    l = n < 0 ? l + 1 : 0;
    wins = Math.max(wins, w);
    losses = Math.max(losses, l);
  }
  return { wins, losses };
}

export function goldSummary(r: GoldOptionsStraddleResponse, inputs: GoldRunInputs, inrPerUsd: number): StraddleSummary {
  const trades = r.trades.map((t) => goldTradeRow(t, inrPerUsd));
  const n = r.trades.length || 1;
  const sum = (f: (t: GoldOptionsStraddleTrade) => number) => r.trades.reduce((acc, t) => acc + f(t), 0);
  const gross = r.trades.map((t) => Number(t.gross_pnl_usd));
  const costs = sum((t) => Number(t.costs_usd));
  const combined = sum((t) => Number(t.combined_entry_price_usd));
  const drawdown = Math.abs(Number(r.max_drawdown_usd));
  const run = streaks(r.trades.map((t) => Number(t.net_pnl_usd)));
  return {
    backtest_id: r.backtest_id,
    inr_per_usd: String(inrPerUsd),
    traded_sessions: r.traded_sessions,
    requested_sessions: r.requested_sessions,
    initial_capital_usd: r.initial_capital_usd,
    ending_equity_usd: r.ending_equity_usd,
    coverage_skipped_dates: r.skipped_dates.map((d) => d.date),
    gross_pnl_inr: r.gross_pnl_inr,
    net_pnl_inr: r.net_pnl_inr,
    total_costs_inr: money(costs * inrPerUsd),
    total_commission_inr: money(costs * inrPerUsd),
    fee_bps: String(inputs.feeBps),
    slippage_points: String(inputs.slippagePoints),
    return_pct: r.capital_return_pct,
    capital_return_pct: r.capital_return_pct,
    gross_profit_inr: money(gross.filter((g) => g > 0).reduce((a, b) => a + b, 0) * inrPerUsd),
    gross_loss_inr: money(-gross.filter((g) => g < 0).reduce((a, b) => a + b, 0) * inrPerUsd),
    max_drawdown_inr: money(drawdown * inrPerUsd),
    net_drawdown_inr: money(drawdown * inrPerUsd),
    average_strike: money(sum((t) => Number(t.strike)) / n),
    average_spot_at_entry_usd: money(sum((t) => Number(t.spot_at_entry)) / n),
    average_holding_minutes: money(sum((t) => t.holding_minutes) / n),
    stop_loss_exits: r.exit_counts.stop_loss ?? 0,
    take_profit_exits: r.exit_counts.take_profit ?? 0,
    breakeven_exits: r.exit_counts.breakeven_stop ?? 0,
    trailing_sl_exits: r.exit_counts.trailing_stop_loss ?? 0,
    scheduled_exits: r.exit_counts.scheduled_exit ?? 0,
    sharpe_ratio: r.sharpe_ratio ?? undefined,
    max_consecutive_wins: run.wins,
    max_consecutive_losses: run.losses,
    entry_price_totals: {
      ce_usd: money(sum((t) => Number(t.ce.entry_price))),
      pe_usd: money(sum((t) => Number(t.pe.entry_price))),
      combined_usd: money(combined),
      credit_usd: money(combined * inputs.lots * XAUT_PER_LOT),
    },
    trades,
  };
}

/** The trade's own replay bars as the BTC process-view payload. The SL line is the gross P&L floor as a premium. */
export function goldTimeline(
  t: GoldOptionsStraddleTrade,
  lots: number,
  intervalMinutes: number,
  inrPerUsd: number,
): StraddleDayTimelineResponse {
  const scale = lots * XAUT_PER_LOT || 1;
  const entry = Number(t.combined_entry_price_usd);
  const inr = (v: number | null | undefined) => (v == null ? null : money(v * inrPerUsd));
  let step = 0;
  let lastFloor: number | null | undefined;
  const intervals: StraddleTimelineInterval[] = (t.timeline ?? []).map((b) => {
    if (b.sl_usd != null && lastFloor != null && b.sl_usd !== lastFloor) step += 1;
    lastFloor = b.sl_usd;
    return {
      time_ist: b.time_ist,
      btc_spot: b.btc_spot == null ? null : String(b.btc_spot),
      sl_spot: null,
      call_price: String(b.call_price),
      put_price: String(b.put_price),
      combined_price: String(b.combined_premium),
      sl_premium: (b.sl_usd == null ? entry : entry - b.sl_usd / scale).toFixed(4),
      sl_remaining_pct: null,
      trail_step: step,
      sl_floor_inr: inr(b.sl_usd),
      commission_inr: inr(b.fees_usd),
      gross_pnl_inr: inr(b.pnl_usd),
      net_pnl_inr: inr(b.net_pnl_usd ?? b.pnl_usd),
      return_pct: null,
      status: b.status as StraddleTimelineInterval["status"],
    };
  });
  return {
    date: t.date,
    entry_ist: t.ce.entry_ist,
    exit_ist: t.ce.exit_ist,
    strike: t.strike,
    spot_at_entry: t.spot_at_entry,
    spot_at_exit: t.spot_at_exit,
    call_symbol: t.ce.symbol,
    put_symbol: t.pe.symbol,
    call_entry: t.ce.entry_price,
    put_entry: t.pe.entry_price,
    combined_entry: t.combined_entry_price_usd,
    initial_sl_usd: t.initial_sl_usd,
    take_profit_usd: t.take_profit_usd,
    protected_sl_usd: t.protected_sl_usd,
    tp_enabled_at_exit: t.tp_enabled_at_exit,
    call_exit: t.ce.exit_price,
    put_exit: t.pe.exit_price,
    combined_exit: (Number(t.ce.exit_price) + Number(t.pe.exit_price)).toFixed(4),
    exit_reason: t.exit_reason,
    data_source: t.pricing_source ?? "delta_api",
    holding_minutes: t.holding_minutes,
    gross_pnl_inr: t.gross_pnl_inr,
    net_pnl_inr: t.net_pnl_inr,
    commission_inr: money(Number(t.costs_usd) * inrPerUsd),
    return_pct: t.return_pct,
    inr_per_usd: String(inrPerUsd),
    has_costs: true,
    interval_minutes: intervalMinutes,
    intervals,
  };
}
