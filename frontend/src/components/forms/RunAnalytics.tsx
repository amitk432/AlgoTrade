import { displayDate } from "./backtestDate";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { StraddleSummary } from "../../api/backtestApi";

import { useBacktestCurrency } from "./BacktestCurrency";
const compact = new Intl.NumberFormat("en-IN", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const percent = (v: number) => v.toFixed(1) + "%";

export function RunAnalytics({
  result,
  inputs,
}: {
  result: StraddleSummary;
  inputs?: FormData;
}) {
  const { both, usd, inrFromUsd } = useBacktestCurrency();
  const trades = result.trades ?? [];
  if (!trades.length) return null;
  let cumulative = 0;
  const data = trades.map((t) => {
    const daily = Number(t.gross_pnl_inr);
    cumulative =
      t.cumulative_pnl_inr != null
        ? Number(t.cumulative_pnl_inr)
        : cumulative + daily;
    return {
      date: displayDate(t.date),
      daily,
      cumulative: Math.round(cumulative * 100) / 100,
    };
  });
  const premiumTotals = trades.reduce(
    (total, trade) => ({
      entry:
        total.entry +
        Number(trade.ce.entry_price) +
        Number(trade.pe.entry_price),
      exit:
        total.exit + Number(trade.ce.exit_price) + Number(trade.pe.exit_price),
    }),
    { entry: 0, exit: 0 },
  );
  const wins = data.filter((t) => t.daily > 0).length;
  const losses = data.filter((t) => t.daily < 0).length;
  const best = data.reduce((a, b) => (a.daily >= b.daily ? a : b));
  const worst = data.reduce((a, b) => (a.daily <= b.daily ? a : b));
  const grossProfit = Number(result.gross_profit_inr),
    grossLoss = Number(result.gross_loss_inr);
  const minutes = trades.reduce(
    (sum, t) =>
      sum +
      (t.holding_minutes ??
        (Date.parse(t.ce.exit_ist) - Date.parse(t.ce.entry_ist)) / 60000),
    0,
  );
  const metrics = [
    [
      "Completed straddles",
      String(trades.length),
      String(trades.length * 2) + " option legs",
    ],
    [
      "Winning / losing",
      wins + " / " + losses,
      trades.length - wins - losses + " breakeven",
    ],
    [
      "Win rate",
      percent((100 * wins) / trades.length),
      "Of completed straddles",
    ],
    [
      "Lots per leg",
      String(inputs?.get("lot_size") ?? "—"),
      "Fixed position size",
    ],
    [
      "Test duration",
      result.requested_sessions + " days",
      String(result.requested_sessions - trades.length) + " skipped",
    ],
    [
      "Average holding time",
      Math.round(minutes / trades.length) + " min",
      "Entry to exit",
    ],
    [
      "Average trade",
      both(Number(result.gross_pnl_inr) / trades.length),
      "Gross P&L per straddle",
    ],
    [
      "Profit factor",
      grossLoss ? (grossProfit / grossLoss).toFixed(2) : "—",
      grossLoss ? "Gross profit ÷ gross loss" : "No losing trades",
    ],
    ["Best day", both(best.daily), best.date],
    ["Worst day", both(worst.daily), worst.date],
    ["Gross profit", both(grossProfit), "Winning straddles"],
    ["Gross loss", both(grossLoss), "Losing straddles"],
  ];
  const axes = (
    <>
      <CartesianGrid stroke="var(--border)" vertical={false} />
      <XAxis
        dataKey="date"
        minTickGap={32}
        tick={{ fill: "var(--text-muted)", fontSize: 11 }}
      />
      <YAxis
        tickFormatter={(v) => compact.format(v)}
        width={52}
        tick={{ fill: "var(--text-muted)", fontSize: 11 }}
      />
      <Tooltip
        formatter={(v) => both(Number(v))}
        contentStyle={{
          background: "var(--surface)",
          borderColor: "var(--border)",
        }}
      />
      <ReferenceLine y={0} stroke="var(--text-muted)" />
    </>
  );
  return (
    <>
      <p className="run-dates">
        {displayDate(String(inputs?.get("start_date") ?? trades[0].date))} –{" "}
        {displayDate(
          String(inputs?.get("end_date") ?? trades[trades.length - 1].date),
        )}{" "}
        ·{" "}
        {String(
          inputs?.get("entry_time") ?? trades[0].ce.entry_ist.slice(11, 16),
        )}{" "}
        IST entry
      </p>
      <dl className="analysis-stats">
        {metrics.map(([label, value, note]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            <small>{note}</small>
          </div>
        ))}
      </dl>
      <dl
        className="premium-summary"
        aria-label="Average combined premiums per BTC"
      >
        {(
          [
            ["Average combined entry premium", premiumTotals.entry],
            ["Average combined exit premium", premiumTotals.exit],
          ] as const
        ).map(([label, total]) => {
          const average = total / trades.length;
          return (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {usd(average)}{" "}
                <span className="secondary-amount">
                  {inrFromUsd(average)} per BTC
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="replay-charts">
        <figure>
          <figcaption>Cumulative gross P&amp;L (₹)</figcaption>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={data} accessibilityLayer>
              {axes}
              <Area
                name="Cumulative P&L"
                type="linear"
                dataKey="cumulative"
                stroke="var(--accent)"
                fill="var(--accent)"
                fillOpacity={0.12}
                dot={data.length < 20}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </figure>
        <figure>
          <figcaption>Daily gross P&amp;L (₹)</figcaption>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data} accessibilityLayer>
              {axes}
              <Bar
                name="Daily P&L"
                dataKey="daily"
                maxBarSize={48}
                isAnimationActive={false}
              >
                {data.map((t) => (
                  <Cell
                    key={t.date}
                    fill={t.daily < 0 ? "var(--loss)" : "var(--accent)"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </figure>
      </div>
    </>
  );
}
