/* Plain-language reasons shown in status tooltips (Pill reason=…). Presentation only. */

const EXIT_EXPLAIN: Record<string, string> = {
  stop: "Closed after the stop-loss level was reached.",
  stop_gap: "The market opened beyond the stop-loss level.",
  target: "Closed after the take-profit level was reached.",
  end_of_data: "Closed because the backtest date range ended.",
  scheduled_exit: "Closed at the scheduled exit time.",
  take_profit: "Closed because the combined premium decayed to the take-profit target.",
  stop_loss: "Closed because the combined premium rose to the stop-loss level.",
  breakeven_stop: "Closed at breakeven: the stop had moved to cover fees plus the profit buffer.",
  trailing_stop_loss: "Closed by the trailing stop after the premium bounced back from its best level.",
  trailing_stop: "Closed by the trailing stop after price pulled back from its best level.",
  premium_imbalance: "Closed because one leg's premium reached 3× the other leg's.",
  signal_exit: "Closed because the strategy's exit signal fired.",
  reverse_signal: "Closed because an opposite entry signal fired.",
  max_hold: "Closed after reaching the maximum holding time.",
  end_of_range: "Closed because the backtest date range ended.",
  entry: "Both legs were sold at this point.",
  open: "Position open and being monitored.",
  breakeven: "Stop moved to breakeven: fees plus the profit buffer are now locked.",
  trailing: "Trailing stop is active and follows the premium down.",
};

/** Why a backtest / timeline trade ended (or what its state means). */
export function exitReason(code?: string | null, extra?: string): string {
  if (!code) return extra ?? "No exit recorded for this trade.";
  const base = EXIT_EXPLAIN[code] ?? `Closed: ${code.replace(/_/g, " ")}.`;
  return extra ? `${base} ${extra}` : base;
}

/** Why a live/paper algo cycle has its status. */
export function cycleReason(c: { status: string; close_reason?: string | null; exit_time_utc?: string | null }): string {
  const why = c.close_reason?.trim();
  if (!cycleExitLabel(c)) return why || "Open: both legs are monitored for stop loss, take profit and the exit time.";
  if (!why) return "Closed. No exit reason was recorded for this cycle.";
  return EXIT_EXPLAIN[why] ?? why;
}

export function cycleExitLabel(cycle: Parameters<typeof cycleReason>[0]): string | null {
  if (!cycle.exit_time_utc && cycle.status !== "closed") return null;
  return exitLabel(cycle.close_reason);
}

/** Short label for a recorded exit reason. */
export function exitLabel(recorded?: string | null): string {
  const reason = recorded?.trim().toLowerCase() ?? "";
  const auto = /hit default (\d+%) (sl|tp)/.exec(reason);
  if (auto) return `${auto[2].toUpperCase()} hit (default ${auto[1]})`;
  if (/^emergency stop/.test(reason)) return "Emergency stop";
  if (/^scheduled[ _-]exit/.test(reason)) return "Scheduled exit";
  if (/^take[ _-]profit$|hit take-profit/.test(reason)) return "TP hit";
  if (/^stop[ _-]loss$|hit hard stop-loss/.test(reason)) return "SL hit";
  if (/^trailing[ _-]stop[ _-]loss$|trailing sl floor/.test(reason)) return "Trailing SL hit";
  if (/^breakeven[ _-]stop$|breakeven sl floor/.test(reason)) return "Breakeven SL hit";
  if (/expired|^settlement/.test(reason)) return "Expired / settled";
  if (/^reconciled/.test(reason)) return "External close / settlement";
  if (/^closed \d+\/\d+ active trade/.test(reason)) return "Balance protection";
  if (/^entry failed/.test(reason)) return "Entry failed";
  if (/^manual/.test(reason)) return "Manual close";
  return reason ? "Other exit" : "Reason unavailable";
}

/** Why an exchange order is in its state. */
export function orderReason(o: { state: string; cancellation_reason?: string | null; average_fill_price?: number | null; stop_order_type?: string | null }): string {
  const s = o.state.toLowerCase();
  if (s === "cancelled") return o.cancellation_reason ? `Cancelled: ${o.cancellation_reason.replace(/_/g, " ")}.` : "Cancelled before it was fully filled.";
  if (s === "closed" || s === "filled") return o.average_fill_price != null ? "Filled completely on Delta Exchange." : "Closed on Delta Exchange.";
  if (s === "open") return "Resting on the order book, waiting to fill.";
  if (s === "pending") return o.stop_order_type ? "Stop order waiting for its trigger price." : "Sent to Delta Exchange, waiting for confirmation.";
  return `Delta Exchange reports this order as ${s}.`;
}

/** Why an algo is active or paused. */
export function algoReason(a: { is_active: boolean; last_message?: string | null; last_status?: string | null }): string {
  const last = a.last_message?.trim() || a.last_status?.replace(/_/g, " ");
  if (a.is_active) return last ? `Active. Latest: ${last}` : "Active: trades on its scheduled days and times.";
  return last ? `Paused. Latest: ${last}` : "Paused: no new entries until you resume it.";
}
