import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  compactBacktestId,
  getAutomationHeatmap,
  listSavedBacktests,
  runMonteCarlo,
  runWalkForward,
  type MonteCarloResponse,
  type ParameterHeatmapResponse,
  type WalkForwardResponse,
} from "../api/backtestApi";
import { CustomSelect } from "../components/ui/CustomSelect";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { DataError, DataState, SectionHeading } from "../components/ui/Workspace";
import { formatMoney } from "../utils/finance";

export default function QuantLabPage() {
  const manualList = useQuery({
    queryKey: ["quant-saved-manual"],
    queryFn: () => listSavedBacktests("manual"),
  });
  const autoList = useQuery({
    queryKey: ["quant-saved-auto"],
    queryFn: () => listSavedBacktests("automation"),
  });

  const [selectedBacktest, setSelectedBacktest] = useState("");
  const [simulations, setSimulations] = useState("1000");
  const [seed, setSeed] = useState("42");
  const [folds, setFolds] = useState("4");

  const [mcResult, setMcResult] = useState<MonteCarloResponse | null>(null);
  const [wfResult, setWfResult] = useState<WalkForwardResponse | null>(null);

  const [selectedBatch, setSelectedBatch] = useState("");
  const [xAxis, setXAxis] = useState("entry_time");
  const [yAxis, setYAxis] = useState("exit_time");
  const [metric, setMetric] = useState("return_pct");
  const [heatmap, setHeatmap] = useState<ParameterHeatmapResponse | null>(null);

  useEffect(() => {
    if (!selectedBacktest && manualList.data?.length) {
      setSelectedBacktest(manualList.data[0].backtest_id);
    }
  }, [manualList.data, selectedBacktest]);

  useEffect(() => {
    if (!selectedBatch && autoList.data?.length) {
      setSelectedBatch(autoList.data[0].backtest_id);
    }
  }, [autoList.data, selectedBatch]);

  const mcMut = useMutation({
    mutationFn: runMonteCarlo,
    onSuccess: setMcResult,
  });
  const wfMut = useMutation({
    mutationFn: runWalkForward,
    onSuccess: setWfResult,
  });
  const hmMut = useMutation({
    mutationFn: () => getAutomationHeatmap(selectedBatch, { x_axis: xAxis, y_axis: yAxis, metric }),
    onSuccess: setHeatmap,
  });

  const wfTable = useTableData(wfResult?.folds ?? [], {
    defaultSort: { key: "fold", dir: "asc" },
    accessors: {
      fold: (f) => f.fold,
      is_trades: (f) => f.is_trades,
      is_return: (f) => f.is_return_pct,
      is_win: (f) => f.is_win_rate_pct,
      oos_trades: (f) => f.oos_trades,
      oos_return: (f) => f.oos_return_pct,
      oos_win: (f) => f.oos_win_rate_pct,
      oos_sharpe: (f) => f.oos_sharpe,
    },
  });

  const cellMap = new Map<string, number | null>();
  let minVal = Infinity;
  let maxVal = -Infinity;
  if (heatmap) {
    for (const c of heatmap.cells) {
      cellMap.set(`${c.x}::${c.y}`, c.value);
      if (c.value != null) {
        minVal = Math.min(minVal, c.value);
        maxVal = Math.max(maxVal, c.value);
      }
    }
  }

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Quantitative Research Lab</h1>
          <p className="hint">Monte Carlo bootstrap resampling, rolling Walk-Forward evaluation, Parameter Sensitivity Heatmaps, and printable PDF reports.</p>
        </div>
        <div className="actions no-print">
          <button type="button" className="secondary" onClick={() => window.print()}>
            Print / Save PDF Report
          </button>
        </div>
      </div>

      {/* Monte Carlo + Walk-Forward */}
      <section className="panel">
        <SectionHeading
          title="Monte Carlo & Walk-Forward Analysis"
          description="Select any saved Strategy Backtest to evaluate sequence robustness and out-of-sample stability."
        />
        {manualList.isPending ? (
          <DataState kind="loading" title="Loading saved backtests…" />
        ) : !manualList.data?.length ? (
          <DataState kind="empty" title="No saved Strategy Backtests" detail="Run a Strategy Backtest first to unlock Monte Carlo and Walk-Forward analysis." />
        ) : (
          <div className="fields">
            <label>
              Saved Strategy Backtest
              <CustomSelect
                ariaLabel="Select saved backtest"
                value={selectedBacktest}
                onChange={setSelectedBacktest}
                options={manualList.data.map((b) => ({
                  value: b.backtest_id,
                  label: `${compactBacktestId(b.backtest_id)} (${b.return_pct.toFixed(1)}%)`,
                }))}
              />
            </label>
            <label>
              Simulations
              <input type="number" min="100" max="5000" step="100" value={simulations} onChange={(e) => setSimulations(e.target.value)} />
            </label>
            <label>
              Random Seed
              <input type="number" min="0" value={seed} onChange={(e) => setSeed(e.target.value)} />
            </label>
            <label>
              Walk-Forward Folds
              <input type="number" min="2" max="10" value={folds} onChange={(e) => setFolds(e.target.value)} />
            </label>
          </div>
        )}
        {manualList.data?.length ? (
          <div className="actions end no-print" style={{ marginTop: "var(--s3)" }}>
            <button
              type="button"
              disabled={!selectedBacktest || mcMut.isPending}
              onClick={() => mcMut.mutate({ backtest_id: selectedBacktest, simulations: Number(simulations) || 1000, seed: Number(seed) || 42 })}
            >
              {mcMut.isPending ? "Running Monte Carlo…" : "Run Monte Carlo"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!selectedBacktest || wfMut.isPending}
              onClick={() => wfMut.mutate({ backtest_id: selectedBacktest, folds: Number(folds) || 4, in_sample_ratio: 0.7 })}
            >
              {wfMut.isPending ? "Running Walk-Forward…" : "Run Walk-Forward"}
            </button>
          </div>
        ) : null}
      </section>

      {mcMut.isError && <DataError error={mcMut.error} retry={() => mcMut.reset()} title="Monte Carlo failed" />}
      {wfMut.isError && <DataError error={wfMut.error} retry={() => wfMut.reset()} title="Walk-Forward failed" />}

      {mcResult && (
        <section className="panel">
          <SectionHeading
            title={`Monte Carlo Distribution (${mcResult.simulations.toLocaleString()} paths · seed ${mcResult.seed})`}
            description={mcResult.assumptions}
          />
          <dl className="kpis">
            <div>
              <dt>Median Return (P50)</dt>
              <dd className={mcResult.return_pct_percentiles.p50 >= 0 ? "gain" : "loss"}>
                {mcResult.return_pct_percentiles.p50.toFixed(2)}%
                <small>Median Equity {formatMoney(mcResult.equity_percentiles.p50, "USD")}</small>
              </dd>
            </div>
            <div>
              <dt>5th–95th Return Band</dt>
              <dd>
                {mcResult.return_pct_percentiles.p5.toFixed(1)}% → {mcResult.return_pct_percentiles.p95.toFixed(1)}%
              </dd>
            </div>
            <div>
              <dt>Median / 95th Max DD</dt>
              <dd className="loss">
                {mcResult.max_drawdown_pct_percentiles.p50.toFixed(1)}% / {mcResult.max_drawdown_pct_percentiles.p95.toFixed(1)}%
              </dd>
            </div>
            <div>
              <dt>Capital Depletion Prob.</dt>
              <dd className={mcResult.depletion_probability_pct > 5 ? "loss" : "gain"}>
                {mcResult.depletion_probability_pct.toFixed(2)}%
              </dd>
            </div>
          </dl>
          <div style={{ width: "100%", height: 240, marginTop: "var(--s3)" }}>
            <ResponsiveContainer>
              <BarChart data={mcResult.histogram}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="range_label" tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="var(--accent)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {wfResult && (
        <section className="panel">
          <SectionHeading
            title="Walk-Forward In-Sample vs Out-of-Sample"
            description={`Avg IS ${wfResult.avg_is_return_pct}% · Avg OOS ${wfResult.avg_oos_return_pct}% · Efficiency ${wfResult.oos_efficiency_ratio} · Positive OOS Folds ${wfResult.positive_oos_folds}/${wfResult.folds.length}`}
          />
          <div className="scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <SortTh label="Fold" sortKey="fold" sort={wfTable.sort} onSort={wfTable.toggleSort} />
                  <SortTh label="IS Trades" sortKey="is_trades" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                  <SortTh label="IS Return %" sortKey="is_return" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                  <SortTh label="IS Win %" sortKey="is_win" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                  <SortTh label="OOS Trades" sortKey="oos_trades" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                  <SortTh label="OOS Return %" sortKey="oos_return" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                  <SortTh label="OOS Win %" sortKey="oos_win" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                  <SortTh label="OOS Sharpe" sortKey="oos_sharpe" sort={wfTable.sort} onSort={wfTable.toggleSort} num />
                </tr>
              </thead>
              <tbody>
                {wfTable.pagedRows.map((f) => (
                  <tr key={f.fold}>
                    <td><strong>Fold {f.fold}</strong></td>
                    <td className="num">{f.is_trades}</td>
                    <td className={`num ${f.is_return_pct >= 0 ? "gain" : "loss"}`}>{f.is_return_pct}%</td>
                    <td className="num">{f.is_win_rate_pct}%</td>
                    <td className="num">{f.oos_trades}</td>
                    <td className={`num ${f.oos_return_pct >= 0 ? "gain" : "loss"}`}>{f.oos_return_pct}%</td>
                    <td className="num">{f.oos_win_rate_pct}%</td>
                    <td className="num">{f.oos_sharpe}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={wfTable.page}
            totalPages={wfTable.totalPages}
            totalRows={wfTable.totalRows}
            pageSize={wfTable.pageSize}
            onPageChange={wfTable.setPage}
            onPageSizeChange={wfTable.setPageSize}
          />
        </section>
      )}

      {/* Parameter Sensitivity Heatmap */}
      <section className="panel">
        <SectionHeading
          title="Parameter Sensitivity Heatmap"
          description="Visualize 2D robustness across saved Parameter Optimization sweeps."
        />
        {!autoList.data?.length ? (
          <DataState kind="empty" title="No saved Parameter Optimization runs" detail="Run a Parameter Optimization sweep to render 2D sensitivity heatmaps." />
        ) : (
          <>
            <div className="fields">
              <label>
                Optimization Batch
                <CustomSelect
                  ariaLabel="Select optimization batch"
                  value={selectedBatch}
                  onChange={setSelectedBatch}
                  options={autoList.data.map((a) => ({
                    value: a.backtest_id,
                    label: `${compactBacktestId(a.backtest_id)} (${a.return_pct.toFixed(1)}%)`,
                  }))}
                />
              </label>
              <label>
                X Axis
                <CustomSelect
                  ariaLabel="X axis parameter"
                  value={xAxis}
                  onChange={setXAxis}
                  options={[
                    { value: "entry_time", label: "Entry Time" },
                    { value: "exit_time", label: "Exit Time" },
                    { value: "stop_loss", label: "Stop Loss" },
                    { value: "take_profit", label: "Take Profit" },
                  ]}
                />
              </label>
              <label>
                Y Axis
                <CustomSelect
                  ariaLabel="Y axis parameter"
                  value={yAxis}
                  onChange={setYAxis}
                  options={[
                    { value: "exit_time", label: "Exit Time" },
                    { value: "entry_time", label: "Entry Time" },
                    { value: "stop_loss", label: "Stop Loss" },
                    { value: "take_profit", label: "Take Profit" },
                  ]}
                />
              </label>
              <label>
                Metric
                <CustomSelect
                  ariaLabel="Heatmap metric"
                  value={metric}
                  onChange={setMetric}
                  options={[
                    { value: "return_pct", label: "Return %" },
                    { value: "sharpe_ratio", label: "Sharpe Ratio" },
                    { value: "net_pnl_usd", label: "Net P&L (USD)" },
                    { value: "max_drawdown_pct", label: "Max Drawdown %" },
                  ]}
                />
              </label>
            </div>
            <div className="actions end no-print" style={{ marginTop: "var(--s3)" }}>
              <button type="button" disabled={!selectedBatch || hmMut.isPending} onClick={() => hmMut.mutate()}>
                {hmMut.isPending ? "Building Heatmap…" : "Generate Heatmap"}
              </button>
            </div>
          </>
        )}

        {hmMut.isError && <DataError error={hmMut.error} retry={() => hmMut.reset()} title="Heatmap generation failed" />}

        {heatmap && (
          <div className="scroll" style={{ marginTop: "var(--s3)" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{heatmap.y_axis} \ {heatmap.x_axis}</th>
                  {heatmap.x_values.map((xv) => (
                    <th key={xv} className="num">{xv}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heatmap.y_values.map((yv) => (
                  <tr key={yv}>
                    <td><strong>{yv}</strong></td>
                    {heatmap.x_values.map((xv) => {
                      const v = cellMap.get(`${xv}::${yv}`) ?? null;
                      const norm = v != null && maxVal > minVal ? (v - minVal) / (maxVal - minVal) : 0.5;
                      const bg =
                        v == null
                          ? "transparent"
                          : v >= 0
                            ? `rgba(34, 197, 94, ${0.12 + norm * 0.35})`
                            : `rgba(248, 113, 113, ${0.15 + (1 - norm) * 0.35})`;
                      return (
                        <td key={xv} className="num" style={{ background: bg }}>
                          {v != null ? v.toFixed(2) : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
