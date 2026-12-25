import { useState, type FormEvent } from "react";
import { api } from "../api/axios";
import { PageHero, Panel, Pill, Money } from "../design/Glass";
import { DateField } from "../components/ui/Calendar";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Notice, requestError } from "../components/ui/Workspace";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { formatBacktestDuration } from "../utils/date";
import "../design/pages/mt5.css";
import "../design/pages/algo.css";
import "../design/pages/delta-neutral.css";

type CondRow = { setup: string; setups: number; wins: number; probability_pct: number };
type CalRow = { bin: string; count: number; avg_predicted_pct: number; actual_reversal_pct: number };
type RegimeRow = { regime: string; trades: number; win_rate_pct: number; net_pnl_usd: number };
type TradeRow = {
  side: string;
  opened_at: string;
  closed_at: string;
  entry: number;
  exit: number;
  lots: number;
  regime: string;
  score: number;
  prob_pct: number;
  gross: number;
  fees: number;
  net: number;
  r_multiple: number;
  reason: string;
};
type TfResult = {
  timeframe_min: number;
  error?: string;
  bars?: number;
  test_bars?: number;
  capital_usd?: number;
  ending_equity_usd?: number;
  net_pnl_usd?: number;
  return_pct?: number;
  max_drawdown_usd?: number;
  max_drawdown_pct?: number;
  trades_count?: number;
  win_rate_pct?: number;
  profit_factor?: number;
  expectancy_r?: number;
  breakeven_win_rate_pct?: number;
  brier_score?: number | null;
  fees_usd?: number;
  conditional_probs?: CondRow[];
  calibration?: CalRow[];
  regimes?: RegimeRow[];
  trades?: TradeRow[];
};
type SwingResponse = {
  symbol: string;
  start_date: string;
  end_date: string;
  duration_days: number;
  entry_model: string;
  capital_usd: number;
  lots: number;
  fee_model: string;
  source: string;
  error?: string;
  results: TfResult[];
};

const istFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatIst(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : istFmt.format(d);
}

function todayIstIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function reasonTone(reason: string): "gain" | "loss" | "neutral" {
  if (reason === "take_profit") return "gain";
  if (reason === "stop_loss") return "loss";
  return "neutral";
}

export default function SwingReversalPage() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [entryModel, setEntryModel] = useState("probability_engine");
  const [startDate, setStartDate] = useState("2026-01-01");
  const [endDate, setEndDate] = useState(todayIstIso);
  const [capital, setCapital] = useState("1000");
  const [lots, setLots] = useState("1");
  const [tfs, setTfs] = useState<number[]>([1, 5, 15]);
  const [atrPeriod, setAtrPeriod] = useState("14");
  const [horizon, setHorizon] = useState("6");
  const [revMult, setRevMult] = useState("1.5");
  const [invMult, setInvMult] = useState("0.5");
  const [probThreshold, setProbThreshold] = useState("0.45");
  const [scoreThreshold, setScoreThreshold] = useState("55");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<SwingResponse | null>(null);
  const [activeTf, setActiveTf] = useState<number | null>(null);
  const [hidden] = useBalanceVisibility();

  const durationLabel = formatBacktestDuration(startDate, endDate);

  function toggleTf(tf: number) {
    setTfs(prev => {
      if (prev.includes(tf)) return prev.length > 1 ? prev.filter(x => x !== tf) : prev;
      return [...prev, tf].sort((a, b) => a - b);
    });
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setData(null);
    setActiveTf(null);
    try {
      const resp = await api.post<SwingResponse>("/gold/backtest/swing-reversal", {
        symbol,
        start_date: startDate,
        end_date: endDate,
        timeframes: tfs,
        capital_usd: Number(capital) || 1000,
        lots: Number(lots) || 1,
        entry_model: entryModel,
        atr_period: Number(atrPeriod) || 14,
        horizon_bars: Number(horizon) || 6,
        reversal_atr_mult: Number(revMult) || 1.5,
        invalidation_atr_mult: Number(invMult) || 0.5,
        prob_threshold: Number(probThreshold) || 0.45,
        score_threshold: Number(scoreThreshold) || 55,
        zero_fee_mt5: symbol === "XAUUSD",
      });
      if (resp.data.error) {
        setError(resp.data.error);
      } else {
        setData(resp.data);
        const firstValid = resp.data.results.find(r => !r.error)?.timeframe_min ?? null;
        setActiveTf(firstValid);
      }
    } catch (err) {
      setError(requestError(err, "Swing Reversal backtest failed."));
    } finally {
      setBusy(false);
    }
  }

  const selected = data?.results.find(r => r.timeframe_min === activeTf) ?? data?.results[0] ?? null;

  return (
    <div className="g-page algo-page mt5-workspace">
      <PageHero
        title="Swing Reversal Engine"
        subtitle="Probabilistic intraday turning-point research across 1m, 5m and 15m Gold futures using calibrated walk-forward modeling"
      />
      <Panel
        title="Model & backtest configuration"
        subtitle="Zero-fee MT5 Gold (XAUUSD) or official Delta Exchange Gold futures fees (XAUTUSD)."
      >
        {error && <Notice kind="error">{error}</Notice>}
        <form className="mt5-account-form dn-form" onSubmit={submit}>
          <div className="mt5-fields">
            <label>
              Market / feed
              <CustomSelect
                ariaLabel="Market"
                value={symbol}
                onChange={v => { setSymbol(v); setData(null); }}
                options={[
                  { value: "XAUUSD", label: "Gold Futures · MT5 (Zero Fee)" },
                  { value: "XAUTUSD", label: "Gold Futures · Delta (Exchange Fee)" },
                ]}
              />
            </label>
            <label>
              Entry strategy
              <CustomSelect
                ariaLabel="Entry strategy"
                value={entryModel}
                onChange={setEntryModel}
                options={[
                  { value: "probability_engine", label: "Probability Engine (Walk-Forward)" },
                  { value: "weighted_score", label: "Weighted Score (8-Factor)" },
                  { value: "retracement_zones", label: "Retracement Zones (50% / 61.8%)" },
                ]}
              />
            </label>
            <label>
              Initial capital (USD)
              <input type="number" min="1" step="0.01" required value={capital} onChange={e => setCapital(e.target.value)} />
            </label>
            <label>
              Lot size
              <input type="number" min="0.01" step="0.01" required value={lots} onChange={e => setLots(e.target.value)} />
            </label>
            <label>
              Start date
              <DateField name="start" ariaLabel="Start date" value={startDate} onChange={setStartDate} max={endDate} required />
            </label>
            <label>
              End date
              <DateField name="end" ariaLabel="End date" value={endDate} onChange={setEndDate} min={startDate} max={todayIstIso()} required />
            </label>
            <label>
              ATR period
              <input type="number" min="5" max="50" required value={atrPeriod} onChange={e => setAtrPeriod(e.target.value)} />
            </label>
            <label>
              Prediction window (bars)
              <input type="number" min="2" max="30" required value={horizon} onChange={e => setHorizon(e.target.value)} />
            </label>
            <label>
              Reversal target (× ATR)
              <input type="number" min="0.5" max="5" step="0.1" required value={revMult} onChange={e => setRevMult(e.target.value)} />
            </label>
            <label>
              Invalidation SL (× ATR)
              <input type="number" min="0.2" max="3" step="0.1" required value={invMult} onChange={e => setInvMult(e.target.value)} />
            </label>
            <label>
              Prob. threshold
              <input type="number" min="0.15" max="0.9" step="0.01" required value={probThreshold} onChange={e => setProbThreshold(e.target.value)} />
            </label>
            <label>
              Score threshold (/100)
              <input type="number" min="20" max="95" step="1" required value={scoreThreshold} onChange={e => setScoreThreshold(e.target.value)} />
            </label>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", marginTop: "14px" }}>
            <span className="dn-kpi-label" style={{ marginRight: "6px" }}>Timeframes:</span>
            {[1, 5, 15].map(tf => (
              <button
                key={tf}
                type="button"
                className={tfs.includes(tf) ? "primary" : "secondary"}
                style={{ borderRadius: "999px", padding: "6px 14px", fontSize: "0.82rem" }}
                onClick={() => toggleTf(tf)}
              >
                {tf}m
              </button>
            ))}
          </div>

          <div className="dn-form-footer">
            <Notice kind="info">
              {symbol === "XAUUSD" ? "MT5 Gold · Zero commission/fee" : "Delta Exchange Gold · Official fee + 18% GST"}
              {durationLabel ? <> · Duration: <strong>{durationLabel}</strong></> : null}
              {" "}· Chronological walk-forward split (60% train / purge gap / 40% unseen test). Order flow uses an OHLC close-position proxy.
            </Notice>
            <button type="submit" className="primary dn-run-btn" disabled={busy}>
              {busy ? "Running…" : `Run ${tfs.length} TF backtest`}
            </button>
          </div>
        </form>
      </Panel>

      {data && (
        <Panel
          title="Multi-timeframe comparison"
          subtitle={`${data.symbol} · ${formatBacktestDuration(data.start_date, data.end_date)} · ${data.fee_model}`}
        >
          <div className="dn-source-note">{data.source}</div>
          <div className="dn-session-body" style={{ borderTop: "none", padding: 0, background: "transparent" }}>
            <table className="dn-table">
              <thead>
                <tr>
                  <th scope="col">Timeframe</th>
                  <th scope="col" className="num">Bars (OOS)</th>
                  <th scope="col" className="num">Trades</th>
                  <th scope="col" className="num">Win %</th>
                  <th scope="col" className="num">PF</th>
                  <th scope="col" className="num">Expectancy</th>
                  <th scope="col" className="num">Brier</th>
                  <th scope="col" className="num">Max DD</th>
                  <th scope="col" className="num">Net P&amp;L</th>
                  <th scope="col" className="num">Return %</th>
                </tr>
              </thead>
              <tbody>
                {data.results.map(r => (
                  <tr
                    key={r.timeframe_min}
                    onClick={() => !r.error && setActiveTf(r.timeframe_min)}
                    style={{ cursor: r.error ? "default" : "pointer", opacity: activeTf === r.timeframe_min ? 1 : 0.85 }}
                  >
                    <td className="dn-contract">
                      <Pill tone={activeTf === r.timeframe_min ? "accent" : "neutral"} dot={false}>
                        {r.timeframe_min}m
                      </Pill>
                    </td>
                    {r.error ? (
                      <td colSpan={9} className="dn-roll-cell">{r.error}</td>
                    ) : (
                      <>
                        <td className="num">{(r.test_bars ?? 0).toLocaleString()}</td>
                        <td className="num">{r.trades_count ?? 0}</td>
                        <td className="num">{(r.win_rate_pct ?? 0).toFixed(1)}%</td>
                        <td className="num">{(r.profit_factor ?? 0).toFixed(2)}</td>
                        <td className="num">{(r.expectancy_r ?? 0) >= 0 ? "+" : ""}{(r.expectancy_r ?? 0).toFixed(2)}R</td>
                        <td className="num">{r.brier_score != null ? r.brier_score.toFixed(3) : "—"}</td>
                        <td className="num">{(r.max_drawdown_pct ?? 0).toFixed(2)}%</td>
                        <td className="num"><Money value={r.net_pnl_usd ?? 0} masked={hidden} /></td>
                        <td className="num">
                          <Pill tone={(r.return_pct ?? 0) >= 0 ? "gain" : "loss"} dot={false}>
                            {(r.return_pct ?? 0) >= 0 ? "+" : ""}{(r.return_pct ?? 0).toFixed(2)}%
                          </Pill>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {selected && !selected.error && (
        <Panel
          title={`${selected.timeframe_min}m detailed evaluation`}
          subtitle={`Out-of-sample walk-forward results · Breakeven win rate ${selected.breakeven_win_rate_pct ?? 0}%`}
        >
          <div className="dn-kpi-grid">
            <div className="dn-kpi">
              <span className="dn-kpi-label">Initial capital</span>
              <div className="dn-kpi-value">${(selected.capital_usd ?? 1000).toFixed(2)}</div>
              <span className="dn-kpi-sub">{data?.lots ?? 1} lot</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Net profit / P&amp;L</span>
              <div className={`dn-kpi-value ${(selected.net_pnl_usd ?? 0) >= 0 ? "is-gain" : "is-loss"}`}>
                <Money value={selected.net_pnl_usd ?? 0} masked={hidden} />
              </div>
              <span className="dn-kpi-sub">Fees ${(selected.fees_usd ?? 0).toFixed(2)}</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Return %</span>
              <div className="dn-kpi-value">
                <Pill tone={(selected.return_pct ?? 0) >= 0 ? "gain" : "loss"}>
                  {(selected.return_pct ?? 0) >= 0 ? "+" : ""}{(selected.return_pct ?? 0).toFixed(2)}%
                </Pill>
              </div>
              <span className="dn-kpi-sub">Ending ${(selected.ending_equity_usd ?? 1000).toFixed(2)}</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Max drawdown</span>
              <div className={`dn-kpi-value ${(selected.max_drawdown_usd ?? 0) > 0 ? "is-loss" : ""}`}>
                −${(selected.max_drawdown_usd ?? 0).toFixed(2)}
              </div>
              <span className="dn-kpi-sub">{(selected.max_drawdown_pct ?? 0).toFixed(2)}% from peak</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Expectancy</span>
              <div className={`dn-kpi-value ${(selected.expectancy_r ?? 0) >= 0 ? "is-gain" : "is-loss"}`}>
                {(selected.expectancy_r ?? 0) >= 0 ? "+" : ""}{(selected.expectancy_r ?? 0).toFixed(2)}R
              </div>
              <span className="dn-kpi-sub">Brier {selected.brier_score?.toFixed(3) ?? "—"}</span>
            </div>
          </div>

          <div className="dn-sessions">
            <details className="dn-session" open>
              <summary className="dn-session-summary">
                <div className="dn-session-left">
                  <span className="dn-chevron" aria-hidden="true">▸</span>
                  <span className="dn-session-title">Historical conditional probabilities</span>
                  <span className="dn-session-meta">P(Reversal | Condition) on unseen test window</span>
                </div>
              </summary>
              <div className="dn-session-body">
                <table className="dn-table">
                  <thead>
                    <tr>
                      <th scope="col">Setup condition</th>
                      <th scope="col" className="num">Setups</th>
                      <th scope="col" className="num">Reversals</th>
                      <th scope="col" className="num">Observed probability</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selected.conditional_probs ?? []).map(c => (
                      <tr key={c.setup}>
                        <td className="dn-contract">{c.setup}</td>
                        <td className="num">{c.setups.toLocaleString()}</td>
                        <td className="num">{c.wins.toLocaleString()}</td>
                        <td className="num">
                          <Pill tone={c.probability_pct >= 50 ? "gain" : "neutral"} dot={false}>
                            {c.probability_pct.toFixed(1)}%
                          </Pill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>

            <details className="dn-session">
              <summary className="dn-session-summary">
                <div className="dn-session-left">
                  <span className="dn-chevron" aria-hidden="true">▸</span>
                  <span className="dn-session-title">Probability calibration &amp; market regimes</span>
                  <span className="dn-session-meta">Predicted vs actual reversal rate · Regime P&amp;L</span>
                </div>
              </summary>
              <div className="dn-session-body">
                <table className="dn-table">
                  <thead>
                    <tr>
                      <th scope="col">Predicted bin</th>
                      <th scope="col" className="num">Count</th>
                      <th scope="col" className="num">Avg predicted</th>
                      <th scope="col" className="num">Actual reversal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selected.calibration ?? []).map(c => (
                      <tr key={c.bin}>
                        <td className="dn-contract">{c.bin}</td>
                        <td className="num">{c.count.toLocaleString()}</td>
                        <td className="num">{c.avg_predicted_pct.toFixed(1)}%</td>
                        <td className="num">{c.actual_reversal_pct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ height: "12px" }} />
                <table className="dn-table">
                  <thead>
                    <tr>
                      <th scope="col">Market regime</th>
                      <th scope="col" className="num">Trades</th>
                      <th scope="col" className="num">Win %</th>
                      <th scope="col" className="num">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selected.regimes ?? []).map(rg => (
                      <tr key={rg.regime}>
                        <td className="dn-contract">{rg.regime.replaceAll("_", " ")}</td>
                        <td className="num">{rg.trades}</td>
                        <td className="num">{rg.win_rate_pct.toFixed(1)}%</td>
                        <td className="num"><Money value={rg.net_pnl_usd} masked={hidden} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>

            <details className="dn-session">
              <summary className="dn-session-summary">
                <div className="dn-session-left">
                  <span className="dn-chevron" aria-hidden="true">▸</span>
                  <span className="dn-session-title">Trade log (latest {(selected.trades ?? []).length} trades)</span>
                  <span className="dn-session-meta">Click to inspect entry, exit, score, probability &amp; R-multiple</span>
                </div>
              </summary>
              <div className="dn-session-body">
                {(selected.trades ?? []).length === 0 ? (
                  <p className="dn-empty">No trades met the threshold on the unseen test window.</p>
                ) : (
                  <table className="dn-table">
                    <thead>
                      <tr>
                        <th scope="col">Side</th>
                        <th scope="col">Opened (IST)</th>
                        <th scope="col" className="num">Entry</th>
                        <th scope="col">Closed (IST)</th>
                        <th scope="col" className="num">Exit</th>
                        <th scope="col">Regime</th>
                        <th scope="col" className="num">Score</th>
                        <th scope="col" className="num">Prob</th>
                        <th scope="col" className="num">Net P&amp;L</th>
                        <th scope="col" className="num">R</th>
                        <th scope="col">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(selected.trades ?? []).map((t, i) => (
                        <tr key={i}>
                          <td className="dn-contract">
                            <Pill tone={t.side === "long" ? "gain" : "loss"} dot={false}>{t.side}</Pill>
                          </td>
                          <td>{formatIst(t.opened_at)}</td>
                          <td className="num">${t.entry.toFixed(2)}</td>
                          <td>{formatIst(t.closed_at)}</td>
                          <td className="num">${t.exit.toFixed(2)}</td>
                          <td className="dn-roll-cell">{t.regime.replaceAll("_", " ")}</td>
                          <td className="num">{t.score}</td>
                          <td className="num">{t.prob_pct}%</td>
                          <td className="num"><Money value={t.net} masked={hidden} /></td>
                          <td className="num">{t.r_multiple >= 0 ? "+" : ""}{t.r_multiple.toFixed(2)}R</td>
                          <td><Pill tone={reasonTone(t.reason)} dot={false}>{t.reason.replaceAll("_", " ")}</Pill></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </details>
          </div>
        </Panel>
      )}
    </div>
  );
}
