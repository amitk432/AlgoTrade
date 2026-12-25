import { useState } from "react";
import { downloadCsv } from "../../utils/csv";
import { displayDate, displayMonthYear } from "../../utils/date";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { StraddleSummary } from "../../api/backtestApi";
import { useBacktestCurrency } from "./BacktestCurrency";
import { Segmented } from "../../design/Glass";
import "../../design/pages/backtest.css";
import { scheduledExitTotals } from "./scheduledExitTotals";
import { BTC_ASSET, type StraddleAsset } from "./straddleAsset";

export function RunAnalytics({
  result,
  inputs,
  asset = BTC_ASSET,
}: {
  result: StraddleSummary;
  inputs?: FormData;
  asset?: StraddleAsset;
}) {
  const { currency, fromInr, fromUsd, compactInr } = useBacktestCurrency();
  const [windowSize, setWindowSize] = useState(0);
  const [showTable, setShowTable] = useState(false);
  const trades = result.trades ?? [];
  if (!trades.length) return null;

  const hasCosts = result.net_pnl_inr != null;
  const scheduled = scheduledExitTotals(trades);
  const exitClock = String(inputs?.get("exit_time") ?? "");
  const scheduledLabel = !exitClock || exitClock === asset.settlementIst ? "Expiry" : "Scheduled";

  let cumulativeGross = 0;
  let cumulativeNet = 0;
  const dailyTotals = new Map<string, { date: string; daily: number; cumulative: number; cumulativeNet: number }>();
  const monthlyTotals = new Map<string, { month: string; label: string; gross: number; net: number; trades: number; wins: number }>();

  for (const trade of trades) {
    const gross = Number(trade.gross_pnl_inr);
    const net = Number(trade.net_pnl_inr ?? trade.gross_pnl_inr);
    cumulativeGross = trade.cumulative_pnl_inr != null ? Number(trade.cumulative_pnl_inr) : cumulativeGross + gross;
    cumulativeNet = trade.cumulative_net_pnl_inr != null ? Number(trade.cumulative_net_pnl_inr) : cumulativeNet + net;
    dailyTotals.set(trade.date, {
      date: displayDate(trade.date),
      daily: (dailyTotals.get(trade.date)?.daily ?? 0) + (hasCosts ? net : gross),
      cumulative: Math.round(cumulativeGross * 100) / 100,
      cumulativeNet: Math.round(cumulativeNet * 100) / 100,
    });

    const ym = trade.date.slice(0, 7);
    const prev = monthlyTotals.get(ym) ?? {
      month: ym,
      label: displayMonthYear(ym),
      gross: 0,
      net: 0,
      trades: 0,
      wins: 0,
    };
    prev.gross += gross;
    prev.net += net;
    prev.trades += 1;
    if ((hasCosts ? net : gross) > 0) prev.wins += 1;
    monthlyTotals.set(ym, prev);
  }

  const data = Array.from(dailyTotals.values());
  const visible = windowSize ? data.slice(-windowSize) : data;
  const months = Array.from(monthlyTotals.values());
  const premiumTotals = trades.reduce(
    (total, trade) => ({
      entry: total.entry + Number(trade.ce.entry_price) + Number(trade.pe.entry_price),
      exit: total.exit + Number(trade.ce.exit_price) + Number(trade.pe.exit_price),
    }),
    { entry: 0, exit: 0 },
  );

  const wins = trades.filter((t) => Number(t.net_pnl_inr ?? t.gross_pnl_inr) > 0).length;
  const losses = trades.filter((t) => Number(t.net_pnl_inr ?? t.gross_pnl_inr) < 0).length;
  const best = data.reduce((a, b) => (a.daily >= b.daily ? a : b));
  const worst = data.reduce((a, b) => (a.daily <= b.daily ? a : b));
  const grossProfit = Number(result.gross_profit_inr);
  const grossLoss = Number(result.gross_loss_inr);
  const minutes = trades.reduce(
    (sum, t) => sum + (t.holding_minutes ?? (Date.parse(t.ce.exit_ist) - Date.parse(t.ce.entry_ist)) / 60000),
    0,
  );
  const netOrGross = Number(result.net_pnl_inr ?? result.gross_pnl_inr);

  const metrics: [string, string, string, string?][] = [
    [
      "Lots per leg",
      String(inputs?.get("lot_size") ?? "—"),
      inputs?.get("lot_size") ? `${(Number(inputs.get("lot_size")) * asset.unitsPerLot).toFixed(3)} ${asset.unit} per leg` : "Position size",
    ],
    [
      "Selected sessions",
      `${result.requested_sessions} days`,
      `${result.requested_sessions - result.traded_sessions} skipped`,
    ],
    [
      "Average holding time",
      `${Math.round(Number(result.average_holding_minutes ?? minutes / trades.length))} min`,
      "Entry to exit",
    ],
    [
      "Expectancy per trade",
      fromInr(netOrGross / trades.length, true),
      hasCosts ? "Net P&L per straddle" : "Gross P&L per straddle",
    ],
    [
      "Profit factor",
      grossLoss ? (grossProfit / grossLoss).toFixed(2) : "N/A",
      grossLoss ? "Gross profit ÷ gross loss" : "Undefined (0 losing trades)",
    ],
    [
      "Sharpe ratio (ann.)",
      result.sharpe_ratio != null ? result.sharpe_ratio.toFixed(2) : "N/A",
      trades.length < 10 ? `Low sample (${trades.length} trades)` : "Daily return over capital",
    ],
    [
      "Win / loss streaks",
      `${result.max_consecutive_wins ?? 0}W / ${result.max_consecutive_losses ?? 0}L`,
      "Max consecutive runs",
    ],
    ["Best day", fromInr(best.daily, true), best.date],
    ["Worst day", fromInr(worst.daily, true), worst.date],
    ["Gross profit", fromInr(grossProfit), "Winning straddles"],
    ["Gross loss", fromInr(grossLoss), "Losing straddles"],
  ];

  if (hasCosts && result.total_costs_inr != null) {
    metrics.push([
      "Fees & slippage",
      fromInr(Number(result.total_costs_inr)),
      `${result.fee_bps ?? 0} bps · ${result.slippage_points ?? 0} pts`,
    ]);
  }
  if (result.average_strike != null && result.average_spot_at_entry_usd != null) {
    metrics.push(
      ["Average strike", fromUsd(Number(result.average_strike)), "ATM option strike"],
      [`Average ${asset.label} spot`, fromUsd(Number(result.average_spot_at_entry_usd)), "Index & parity spot"],
    );
  }
  metrics.push(
    ["Avg combined entry premium", fromUsd(premiumTotals.entry / trades.length), `Per ${asset.unit}`],
    ["Avg combined exit premium", fromUsd(premiumTotals.exit / trades.length), `Per ${asset.unit}`],
  );

  const outcomes: [string, string | number, string?, string?][] = [
    ["Winning trades", wins, `${((100 * wins) / trades.length).toFixed(1)}% hit rate`, "gain"],
    ["Losing trades", losses, fromInr(-grossLoss), "loss"],
    ["Stop loss hits", result.stop_loss_exits ?? trades.filter((t) => t.exit_reason === "stop_loss").length],
    ["Take profit hits", result.take_profit_exits ?? trades.filter((t) => t.exit_reason === "take_profit").length],
    [`${scheduledLabel} exits · profit`, fromInr(scheduled.profit.cents / 100, true),
      `${scheduled.profit.count} winning`, scheduled.profit.count ? "gain" : undefined],
    [`${scheduledLabel} exits · loss`, fromInr(scheduled.loss.cents / 100, true),
      `${scheduled.loss.count} losing`, scheduled.loss.count ? "loss" : undefined],
    [`${scheduledLabel} exits · total`, scheduled.profit.count + scheduled.loss.count + scheduled.breakeven,
      `${scheduled.breakeven} breakeven`],
    ["Breakeven trades", trades.length - wins - losses],
  ];

  return (
    <>
      <div className="replay-analysis bt-analysis-grid">
        <figure>
          <figcaption>Cumulative {hasCosts ? "net & gross" : "gross"} P&amp;L ({currency})</figcaption>
          <div className="actions bt-chart-tools">
            <Segmented
              label="Trading sessions"
              value={String(windowSize) as "0" | "30" | "90"}
              options={[
                { value: "0", label: "Full run" },
                { value: "30", label: "Last 30" },
                { value: "90", label: "Last 90" },
              ]}
              onChange={(v) => setWindowSize(Number(v))}
            />
          <button type="button" className="secondary pill-btn" aria-pressed={showTable} onClick={() => setShowTable(!showTable)}>{showTable ? "Show chart" : "Show table"}</button>
          <button type="button" className="secondary pill-btn" onClick={() => downloadCsv(visible.map(row => ({
            session_date_ist: row.date, daily_pnl_inr: row.daily, cumulative_gross_inr: row.cumulative,
            ...(hasCosts ? { cumulative_net_inr: row.cumulativeNet } : {}),
          })), asset.code === "BTC" ? "btc-replay-pnl-inr.csv" : `${asset.csvPrefix}-pnl-inr.csv`)}>Export P&amp;L CSV</button></div>
          {showTable ? <div className="scroll pnl-data"><table><caption>Session P&amp;L ({currency})</caption>
            <thead><tr><th scope="col">Session (IST)</th><th scope="col" className="num">Daily {hasCosts ? "net" : "gross"}</th><th scope="col" className="num">Cumulative gross</th>{hasCosts && <th scope="col" className="num">Cumulative net</th>}</tr></thead>
            <tbody>{visible.map(row => <tr key={row.date}><th scope="row">{row.date}</th><td className="num">{fromInr(row.daily,true)}</td>
              <td className="num">{fromInr(row.cumulative,true)}</td>{hasCosts && <td className="num">{fromInr(row.cumulativeNet,true)}</td>}</tr>)}</tbody>
          </table></div> : <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={visible} accessibilityLayer>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="date" minTickGap={32} tick={{ fill: "var(--chart-axis)", fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tickFormatter={compactInr} width={68} tick={{ fill: "var(--chart-axis)", fontSize: 11 }} tickLine={false} axisLine={false} />
              <Tooltip
                formatter={(v, label) => [fromInr(Number(v), true), label]}
                contentStyle={{ background: "var(--tip-bg)", color: "var(--tip-text)", border: 0, borderRadius: "14px", boxShadow: "0 18px 40px -18px rgb(0 0 0 / .6)" }}
                labelStyle={{ color: "var(--tip-text)", opacity: 0.7 }}
                itemStyle={{ color: "var(--tip-text)" }}
              />
              <ReferenceLine y={0} stroke="var(--muted)" strokeDasharray="3 3" />
              <Area name="Gross P&L" type="linear" dataKey="cumulative" stroke="var(--accent)"
                fill="var(--accent)" fillOpacity={hasCosts ? 0.04 : 0.12} dot={data.length < 20} isAnimationActive={false} />
              {hasCosts && (
                <Area name="Net P&L" type="linear" dataKey="cumulativeNet" strokeDasharray="6 2" stroke="var(--gain)"
                  fill="var(--gain)" fillOpacity={0.14} dot={data.length < 20} isAnimationActive={false} />
              )}
            </AreaChart>
          </ResponsiveContainer>}
        </figure>
        <section aria-labelledby="replay-outcomes-heading">
          <h3 id="replay-outcomes-heading">Trade outcomes</h3>
          <dl className="stats replay-outcomes">
            {outcomes.map(([label, value, note, tone]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={tone}>{value}{note && <small>{note}</small>}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      {months.length > 1 && (
        <section aria-labelledby="monthly-heading">
          <div className="monthly-head">
            <h3 id="monthly-heading">Monthly performance ({months.length} months)</h3>
            <span className="hint">{hasCosts ? "Net P&L shown" : "Gross P&L shown"}</span>
          </div>
          <div className="monthly-grid">
            {months.map((m) => {
              const pnl = hasCosts ? m.net : m.gross;
              return (
                <div key={m.month} className="month-card">
                  <div className="month-top">
                    <span>{m.label}</span>
                    <small>{m.trades} trades · {Math.round((100 * m.wins) / m.trades)}%</small>
                  </div>
                  <strong className={pnl > 0 ? "gain" : pnl < 0 ? "loss" : ""}>{fromInr(pnl, true)}</strong>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <details className="disclosure bt-allstats">
        <summary>All statistics
          <span className="hint"> · {displayDate(String(inputs?.get("start_date") ?? trades[0].date))} – {displayDate(
            String(inputs?.get("end_date") ?? trades[trades.length - 1].date))}, {String(
            inputs?.get("entry_time") ?? trades[0].ce.entry_ist.slice(11, 16))} IST entry</span></summary>
        <dl className="stats">
          {metrics.map(([label, value, note, tone]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={tone}>{value}<small>{note}</small></dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}
