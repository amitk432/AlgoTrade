import type { StraddleTradeRow } from "../../api/backtestApi";

export function scheduledExitTotals(trades: StraddleTradeRow[]) {
  const profit = { count: 0, cents: 0 };
  const loss = { count: 0, cents: 0 };
  let breakeven = 0;

  for (const trade of trades) {
    if (trade.exit_reason !== "scheduled_exit") continue;
    const cents = Math.round(Number(trade.gross_pnl_inr) * 100);
    if (cents === 0) {
      breakeven += 1;
      continue;
    }
    const total = cents > 0 ? profit : loss;
    total.count += 1;
    total.cents += cents;
  }

  return { profit, loss, breakeven };
}
