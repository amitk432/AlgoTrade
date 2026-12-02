import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { listSavedBacktests } from "../api/backtestApi";
import { displayDate } from "../components/forms/backtestDate";
import { DataError, DataState, SectionHeading } from "../components/ui/Workspace";
import { formatMoney } from "../utils/finance";

export default function StrategyComparePage() {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const saved = useQuery({
    queryKey: ["saved-backtests", "manual"],
    queryFn: () => listSavedBacktests("manual"),
  });

  const rows = saved.data ?? [];
  const compared = useMemo(() => {
    if (!selectedIds.length) return rows.slice(0, 3);
    return rows.filter((r) => selectedIds.includes(r.backtest_id));
  }, [rows, selectedIds]);

  function toggle(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 4 ? [...prev, id] : prev,
    );
  }

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Strategy Comparison</h1>
          <p className="hint">
            Compare up to 4 saved Strategy Backtest runs side-by-side on Net P&amp;L, Return %, Max Drawdown, and Trades.
          </p>
        </div>
      </div>

      <section className="panel">
        <SectionHeading
          title="Side-by-Side Comparison"
          description="Select runs below to compare (defaults to your 3 most recent saved backtests)."
        />
        {saved.isPending ? (
          <DataState kind="loading" title="Loading saved backtests…" />
        ) : saved.isError ? (
          <DataError error={saved.error} retry={() => void saved.refetch()} title="Could not load saved backtests" />
        ) : !rows.length ? (
          <DataState
            kind="empty"
            title="No saved backtests yet"
            detail="Run a Strategy Backtest first; saved runs appear here automatically for comparison."
          />
        ) : (
          <>
            <div className="chips" aria-label="Select backtests to compare">
              {rows.slice(0, 12).map((r) => (
                <label key={r.backtest_id}>
                  <input
                    type="checkbox"
                    checked={compared.some((c) => c.backtest_id === r.backtest_id)}
                    onChange={() => toggle(r.backtest_id)}
                  />
                  <span>
                    {r.title || r.backtest_id.slice(0, 8)} · {String(r.params?.start_date ?? "—")}→{String(r.params?.end_date ?? "—")}
                  </span>
                </label>
              ))}
            </div>

            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Metric</th>
                    {compared.map((c) => (
                      <th key={c.backtest_id} className="num">
                        {c.title || c.backtest_id.slice(0, 8)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Period</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className="num mono">
                        {String(c.params?.start_date ?? "—")} → {String(c.params?.end_date ?? "—")}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Window (IST)</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className="num mono">
                        {String(c.params?.entry_time ?? "—")} – {String(c.params?.exit_time ?? "—")}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Net P&amp;L (USD)</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className={`num mono ${(c.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss"}`}>
                        {formatMoney(c.net_pnl_usd, "USD", 85, true)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Net Return %</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className={`num mono ${c.return_pct >= 0 ? "gain" : "loss"}`}>
                        {c.return_pct.toFixed(2)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Max Drawdown %</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className="num mono loss">
                        {c.drawdown_pct.toFixed(2)}%
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Trades</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className="num mono">
                        {c.trades_count}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Created</td>
                    {compared.map((c) => (
                      <td key={c.backtest_id} className="num mono">
                        {displayDate(c.created_at)}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
