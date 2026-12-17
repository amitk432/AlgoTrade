// Run: node --test tests/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { goldSummary, goldTimeline, goldTradeRow } from "../src/components/backtesting/goldStraddleAdapter.ts";

const bar = (time: string, pnl: number, sl: number | null, status: string) => ({
  time_ist: time, btc_spot: 3770, call_price: 20, put_price: 20, combined_premium: 40 - pnl / 0.1,
  pnl_usd: pnl, net_pnl_usd: pnl - 0.2, fees_usd: 0.2, sl_usd: sl, status,
});

const trade = (date: string, net: string, gross: string, reason = "scheduled_exit") => ({
  date, strike: "3770", spot_at_entry: "3771", spot_at_exit: "3775", holding_minutes: 420, exit_reason: reason,
  ce: { symbol: "C-XAUT-3770-111226", entry_ist: `${date}T22:00+05:30`, entry_price: "20", exit_ist: `${date}T05:00+05:30`, exit_price: "15" },
  pe: { symbol: "P-XAUT-3770-111226", entry_ist: `${date}T22:00+05:30`, entry_price: "21", exit_ist: `${date}T05:00+05:30`, exit_price: "16" },
  combined_entry_price_usd: "41", gross_pnl_usd: gross, costs_usd: "0.40", net_pnl_usd: net,
  gross_pnl_inr: String(Number(gross) * 85), net_pnl_inr: String(Number(net) * 85), return_pct: "1",
  timeline: [bar("t0", 0, -2, "entry"), bar("t1", 0.5, -2, "open"), bar("t2", 1, 0.3, "breakeven"), bar("t3", 1, 0.6, "trailing")],
});

const response = {
  backtest_id: "XAU-1", symbol: "XAUT" as const, resolution: "5m", settlement_ist: "21:30 IST",
  requested_sessions: 4, traded_sessions: 3, skipped_sessions: 1, skipped_dates: [{ date: "2026-12-05", reason: "no_option_candles" }],
  initial_capital_usd: 100, ending_equity_usd: 101.5, capital_return_pct: "1.50", gross_pnl_usd: "2.70", net_pnl_usd: "1.50",
  gross_pnl_inr: "229.50", net_pnl_inr: "127.50", max_drawdown_usd: "-1.10", win_rate_pct: 66.7, wins: 2, losses: 1,
  sharpe_ratio: 1.2, exit_counts: { scheduled_exit: 2, stop_loss: 1 }, equity_curve: [],
  trades: [trade("2026-12-01", "1.00", "1.40"), trade("2026-12-02", "1.60", "2.00"), trade("2026-12-03", "-1.10", "-0.70", "stop_loss")],
};

test("goldSummary: INR totals, drawdown positive, streaks, exit counts, skipped dates", () => {
  const s = goldSummary(response, { lots: 100, feeBps: 0, slippagePoints: 0.75 }, 85);
  assert.equal(s.backtest_id, "XAU-1");
  assert.equal(s.max_drawdown_inr, "93.50"); // |−1.10| × 85
  assert.equal(s.total_costs_inr, "102.00"); // 3 × 0.40 × 85
  assert.equal(s.gross_profit_inr, "289.00"); // (1.40 + 2.00) × 85
  assert.equal(s.gross_loss_inr, "59.50"); // 0.70 × 85
  assert.deepEqual([s.max_consecutive_wins, s.max_consecutive_losses], [2, 1]);
  assert.deepEqual([s.stop_loss_exits, s.take_profit_exits, s.scheduled_exits], [1, 0, 2]);
  assert.deepEqual(s.coverage_skipped_dates, ["2026-12-05"]);
  assert.equal(s.entry_price_totals?.credit_usd, "12.30"); // 3 × 41 × 100 lots × 0.001
  assert.equal(s.slippage_points, "0.75");
  assert.equal(s.trades?.length, 3);
});

test("goldTradeRow: fees become the per-trade commission in INR", () => {
  const row = goldTradeRow(trade("2026-12-01", "1.00", "1.40"), 85);
  assert.equal(row.commission_inr, "34.00");
  assert.equal(row.net_pnl_inr, "85");
});

test("goldTimeline: SL floor as premium, trail steps count floor changes, statuses pass through", () => {
  const tl = goldTimeline(trade("2026-12-01", "1.00", "1.40"), 100, 5, 85);
  assert.equal(tl.interval_minutes, 5);
  assert.equal(tl.intervals.length, 4);
  assert.equal(tl.intervals[0].sl_premium, "61.0000"); // 41 − (−2 / 0.1)
  assert.equal(tl.intervals[2].sl_premium, "38.0000"); // 41 − (0.3 / 0.1)
  assert.deepEqual(tl.intervals.map((i) => i.trail_step), [0, 0, 1, 2]);
  assert.deepEqual(tl.intervals.map((i) => i.status), ["entry", "open", "breakeven", "trailing"]);
  assert.equal(tl.combined_exit, "31.0000");
});
