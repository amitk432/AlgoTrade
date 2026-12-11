import { OptionChainScene } from "../components/visuals/OptionChainScene";
import { DataScene } from "../components/visuals/DataScene";
import { ProcessScene, TERMINAL_STAGES } from "../components/visuals/ProcessScene";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  fetchDashboardAiInsights,
  getDashboardSummary,
  type DashboardAiInsights,
} from "../api/dashboardApi";
import { getGoldOptionsChain, listGoldBacktests } from "../api/goldApi";
import { listAlgos } from "../api/algoApi";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { CollapsiblePanel, DataState, Notice, SectionHeading, requestError, useDialogA11y } from "../components/ui/Workspace";
import { formatMoney } from "../utils/finance";

type AssetScope = "all" | "btc" | "gold";

function fmtUsd(val: number | null | undefined, signed = false, masked = false): string {
  if (masked) return "••••••";
  return formatMoney(val, "USD", undefined, signed);
}

function toneClass(val: number | null | undefined): string {
  if (val == null || val === 0) return "";
  return val > 0 ? "gain" : "loss";
}

export default function DashboardPage({ onOpenAiSettings }: { onOpenAiSettings?: () => void }) {
  const [view, setView] = useState<"overview" | "markets" | "review">("overview");
  const [assetScope, setAssetScope] = useState<AssetScope>("all");
  const [question, setQuestion] = useState("");
  const [insights, setInsights] = useState<DashboardAiInsights | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const aiDialogRef = useRef<HTMLElement>(null);
  const closeAiModal = useCallback(() => setAiModalOpen(false), []);
  useDialogA11y(aiModalOpen && Boolean(insights), closeAiModal, aiDialogRef);
  const [hideBalances, toggleHideBalances] = useBalanceVisibility();
  const summary = useQuery({
    queryKey: ["dashboard-summary"],
    queryFn: getDashboardSummary,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const goldChain = useQuery({
    queryKey: ["gold-options", "chain", "daily"],
    queryFn: () => getGoldOptionsChain("daily"),
    enabled: assetScope !== "btc",
    staleTime: 15_000,
    retry: false,
  });
  const algosAll = useQuery({
    queryKey: ["algo-strategies"],
    queryFn: listAlgos,
    enabled: assetScope !== "btc",
    staleTime: 30_000,
    retry: false,
  });
  const goldRuns = useQuery({
    queryKey: ["gold", "backtests"],
    queryFn: listGoldBacktests,
    enabled: assetScope !== "btc",
    staleTime: 30_000,
    retry: false,
  });

  const aiMut = useMutation({
    mutationFn: (q?: string) => fetchDashboardAiInsights(q),
    onSuccess: (data) => {
      setInsights(data);
      setAiModalOpen(true);
    },
  });

  const recentTradesTable = useTableData(summary.data?.trade_stats.recent_trades ?? [], {
    defaultSort: { key: "date", dir: "desc" },
    accessors: {
      date: (t) => t.trade_date_ist ?? "",
      symbol: (t) => t.symbol,
      side: (t) => t.side,
      size: (t) => t.size,
      gross: (t) => t.gross_pnl_usd,
      fees: (t) => t.fees_usd,
      net: (t) => t.net_pnl_usd,
    },
  });

  if (summary.isPending) {
    return <DataState kind="loading" title="Loading your personal trading dashboard…" />;
  }

  if (summary.isError || !summary.data) {
    return (
      <div className="stack"><h1>Trading overview</h1><Notice kind="error">
        {requestError(summary.error, "Could not load dashboard summary.")}
      </Notice><div className="actions"><button onClick={() => void summary.refetch()}>Retry dashboard</button></div></div>
    );
  }

  const d = summary.data;
  const p = d.profile;
  const snap = d.account_snapshot;
  const sideways = d.sideways_market;
  const stats = d.trade_stats;

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Trading overview</h1>
          <p className="hint">
            Latest dashboard refresh · {new Date(summary.dataUpdatedAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata" })} IST
          </p>
        </div>
        <div className="portfolio-toolbar">
          {d.delta_active ? (
            <span className="pill pill-gain">Delta connected · {p.delta_key_hint ?? "Active"}</span>
          ) : (
            <Link className="button secondary pill-btn" to="/profile?section=delta">
              <Icon name="key" width="14" height="14" /> {p.delta_configured ? "Review connection" : "Connect exchange"}
            </Link>
          )}
          <button
            type="button"
            className="secondary pill-btn"
            onClick={toggleHideBalances}
            aria-label={hideBalances ? "Show balances" : "Hide balances"}
            title={hideBalances ? "Show balances" : "Hide balances"}
          >
            <Icon name={hideBalances ? "eyeOff" : "eye"} width="14" height="14" />
          </button>
          <button
            type="button"
            className="secondary pill-btn"
            disabled={summary.isFetching}
            onClick={() => void summary.refetch()}
          >
            <Icon name="refresh" width="14" height="14" /> {summary.isFetching ? "Syncing…" : "Sync"}
          </button>
        </div>
      </div>

      {p.delta_configured && d.delta_error && (
        <Notice kind="error">
          Delta Exchange sync warning: {d.delta_error}
        </Notice>
      )}

      {view === "overview" && (
        <ProcessScene title="Trading desk workflow" stages={TERMINAL_STAGES} />
      )}
      {view === "review" && !hideBalances && (
        <DataScene title="Recent trade P&L" description="Review the realized net result of the most recent trades."
          points={stats.recent_trades.filter((trade) => trade.net_pnl_usd != null).slice().reverse().map((trade) => ({
            label: trade.trade_date_ist ?? trade.symbol,
            value: trade.net_pnl_usd!,
            detail: trade.symbol,
          }))}
          format={(value) => fmtUsd(value, true)}
        />
      )}
      <section className="desk-launchpad" aria-label="Quick desk workflows">
        <Link to="/backtesting" className="launch-tile" data-asset="btc">
          <span className="launch-icon"><Icon name="sliders" width="16" height="16" /></span>
          <span>
            <strong>BTC Options Backtest</strong>
            <small>1m/5m straddle replay</small>
          </span>
        </Link>
        <Link to="/backtesting?asset=gold-options" className="launch-tile" data-asset="gold">
          <span className="launch-icon"><Icon name="sliders" width="16" height="16" /></span>
          <span>
            <strong>Gold (XAUT) Backtest</strong>
            <small>2015–2026 options &amp; futures</small>
          </span>
        </Link>
        <Link to="/algo-trade?asset=btc" className="launch-tile">
          <span className="launch-icon"><Icon name="zap" width="16" height="16" /></span>
          <span>
            <strong>Algo Execution Desk</strong>
            <small>{d.algo_summary.active_algos} active strategies</small>
          </span>
        </Link>
        <Link to="/portfolio/active?view=ticket" className="launch-tile">
          <span className="launch-icon"><Icon name="activity" width="16" height="16" /></span>
          <span>
            <strong>Live Order Ticket</strong>
            <small>{d.delta_active ? `${snap.open_positions_count} open positions` : "Manual & straddle fills"}</small>
          </span>
        </Link>
        <Link to="/risk" className="launch-tile">
          <span className="launch-icon"><Icon name="shield" width="16" height="16" /></span>
          <span>
            <strong>Risk &amp; Protection</strong>
            <small>{d.algo_summary.trailing_sl_active ? "Trailing SL armed" : "SL, breakeven & alerts"}</small>
          </span>
        </Link>
      </section>

      <WorkspaceViews label="Trading dashboard" value={view} onChange={setView}
        options={[{ value: "overview", label: "Account overview" }, { value: "markets", label: "Market monitor" }, { value: "review", label: "Trade review" }]} />
      {view === "overview" && <section className="panel">
        <SectionHeading
          title="Account snapshot"
          description={`Timezone ${p.timezone} · ${d.backtests_count} saved backtests · ${stats.total_saved_trades} synced trades.`}
        />
        <dl className="kpis">
          <div>
            <dt>Wallet Balance</dt>
            <dd>
              {fmtUsd(snap.total_balance_usd, false, hideBalances)}
              <small>
                Avail {fmtUsd(snap.available_balance_usd, false, hideBalances)} · Margin {fmtUsd(snap.blocked_margin_usd, false, hideBalances)}
              </small>
            </dd>
          </div>
          <div>
            <dt>Unrealized P&amp;L</dt>
            <dd className={toneClass(snap.unrealized_pnl_usd)}>
              {fmtUsd(d.delta_active ? snap.unrealized_pnl_usd : null, true, hideBalances)}
              <small>{d.delta_active ? `${snap.open_positions_count} open positions` : "Position snapshot unavailable"}</small>
            </dd>
          </div>
          <div>
            <dt>Realized net P&amp;L · {stats.sampled_trades} saved trades</dt>
            <dd className={toneClass(stats.net_pnl_usd)}>
              {fmtUsd(stats.net_pnl_usd, true, hideBalances)}
              <small>
                {stats.win_rate_pct != null ? `${stats.win_rate_pct}% win rate` : "No closed trades"} · {stats.wins}W/{stats.losses}L · Fees {fmtUsd(stats.fees_usd, false, hideBalances)}
              </small>
            </dd>
          </div>
          <div>
            <dt>Algo Trading Engine</dt>
            <dd>
              {d.algo_summary.active_algos} / {d.algo_summary.total_algos} Active
              <small>
                {d.algo_summary.trailing_sl_active ? "Trailing Stop-Loss Active" : "Trailing Stop-Loss Standby"}
              </small>
            </dd>
          </div>
        </dl>
      </section>}

      {view !== "review" && <section className="market-launcher" aria-labelledby="market-workspaces">
        <div className="panel-head"><h2 id="market-workspaces">Market workspaces</h2>
          <div className="mode-tabs" role="tablist" aria-label="Filter market workspaces">
            {([
              ["all", "All Assets"],
              ["btc", "BTC Options"],
              ["gold", "Gold (XAUT)"],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={assetScope === key}
                className={assetScope === key ? "tab-pill is-active" : "tab-pill"}
                onClick={() => { setAssetScope(key); setView("markets"); }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="market-grid">
          {assetScope !== "gold" && <article className="market-tile">
            <div className="market-title"><span className="market-symbol coin-btc" aria-hidden="true">₿</span><div><h3>Bitcoin</h3><span>BTC · Options</span></div></div>
            <div className="market-quote">{fmtUsd(sideways.btc_spot_usd)}<small>Spot price</small></div>
            <div className="market-links"><Link to="/backtesting">BTC Backtest <Icon name="arrowRight" /></Link><Link to="/algo-trade?asset=btc">Algo trading <Icon name="arrowRight" /></Link></div>
          </article>}
          {assetScope !== "btc" && <article className="market-tile">
            <div className="market-title"><span className="market-symbol coin-gold" aria-hidden="true">Au</span><div><h3>Gold</h3><span>XAUT · Options &amp; Futures</span></div></div>
            <div className="market-quote">{fmtUsd(goldChain.data?.spot_usd ?? snap.xaut_spot_usd)}<small>Spot price</small></div>
            <div className="market-links"><Link to="/backtesting?asset=gold-options">Gold Straddle Test <Icon name="arrowRight" /></Link><Link to="/algo-trade?asset=gold">Gold Options Algo <Icon name="arrowRight" /></Link></div>
          </article>}
        </div>
      </section>}
      {view === "overview" && <section className="protection-card" aria-label="Portfolio Protection Status">
        <div className="protection-card-head">
          <div className="protection-card-title">
            <Icon name="shield" width="18" height="18" />
            <Link to="/risk">Portfolio Protection</Link>
          </div>
          <span className={p.balance_protection_enabled ? "pill pill-gain" : "pill"}>
            {p.balance_protection_enabled ? "Rule enabled" : "Disabled"}
          </span>
        </div>
        <div className="protection-metrics">
          <div>
            <div className="protection-metric-label">Peak P&amp;L</div>
            <div className={`protection-metric-val ${(p.balance_protection_peak_pnl_usd ?? 0) > 0 ? "gain" : (p.balance_protection_peak_pnl_usd ?? 0) < 0 ? "loss" : ""}`}>
              {p.balance_protection_peak_pnl_usd != null
                ? fmtUsd(p.balance_protection_peak_pnl_usd, true, hideBalances)
                : "—"}
            </div>
          </div>
          <div>
            <div className="protection-metric-label">Locked Floor</div>
            <div className="protection-metric-val">
              {p.balance_protection_locked_floor_usd != null
                ? fmtUsd(p.balance_protection_locked_floor_usd, true, hideBalances)
                : p.balance_protection_enabled
                  ? p.balance_protection_max_loss_unit === "percent"
                    ? `-${p.balance_protection_max_loss_usd || "10"}% day`
                    : `-$${p.balance_protection_max_loss_usd || "50"}`
                  : "—"}
            </div>
          </div>
          <div>
            <div className="protection-metric-label">Current P&amp;L</div>
            <div className={`protection-metric-val ${toneClass(snap.unrealized_pnl_usd)}`}>
              {fmtUsd(d.delta_active ? snap.unrealized_pnl_usd : null, true, hideBalances)}
            </div>
          </div>
          <div>
            <div className="protection-metric-label">Trailing Activation</div>
            <div className="protection-metric-val">
              {p.balance_protection_trailing_enabled
                ? `+$${p.balance_protection_trail_activation_usd || "15"} (Lock +$${p.balance_protection_breakeven_profit_usd || "2"})`
                : "Hard Loss Only"}
            </div>
          </div>
        </div>
      </section>}

      {view === "markets" && assetScope !== "btc" && goldChain.data && (
        <OptionChainScene key={goldChain.data.active_expiry} asset="Gold" feed={goldChain.data} />
      )}
      {view === "markets" && assetScope !== "btc" && (
        <section className="panel" aria-label="Gold XAUT Options Trading and Backtesting">
          <SectionHeading
            title="Gold (XAUT) Options Straddle · Live & Paper"
            description="Live Delta Exchange XAUT options quotes, ATM straddle execution (Live & Paper), and historical straddle testing."
            action={
              <div className="actions">
                <Link to="/backtesting?asset=gold-options" className="button secondary">Test Gold Straddle</Link>
                <Link to="/algo-trade?asset=gold" className="button secondary">Gold Options Algo</Link>
              </div>
            }
          />
          <dl className="kpis">
            <div>
              <dt>Gold Options Algos</dt>
              <dd>
                {algosAll.data
                  ? (() => {
                      const xaut = algosAll.data.algos.filter((a) => a.symbol === "XAUT");
                      return `${xaut.filter((a) => a.is_active).length} / ${xaut.length} Active`;
                    })()
                  : "—"}
                <small>Live &amp; Paper XAUT straddles</small>
              </dd>
            </div>
            <div>
              <dt>Live ATM Straddle</dt>
              <dd>
                {goldChain.data?.atm ? `$${goldChain.data.atm.combined_mark_usd.toFixed(2)}` : "—"}
                <small>{goldChain.data?.atm ? `Strike $${goldChain.data.atm.strike} · ${goldChain.data.settlement_ist}` : "Delta Exchange feed"}</small>
              </dd>
            </div>
            <div>
              <dt>Listed Contracts</dt>
              <dd>
                {goldChain.data ? goldChain.data.contract_count : "—"}
                <small>{goldChain.data?.expiries.length ? `${goldChain.data.expiries.length} active expiries` : "XAUT calls & puts"}</small>
              </dd>
            </div>
            <div>
              <dt>Saved Futures Backtests</dt>
              <dd>
                {goldRuns.data ? goldRuns.data.length : "—"}
                <small>XAUTUSD perpetual simulations</small>
              </dd>
            </div>
          </dl>
        </section>
      )}

      {view === "markets" && assetScope !== "gold" && (
      <section className="panel">
        <SectionHeading
          title="BTC Sideways & Hedge Window Monitor"
          description="Tracks recent BTC range to spot sideways windows ideal for selling both ATM Call & Put legs."
          action={
            sideways.btc_spot_usd == null || !sideways.samples ? (
              <span className="pill">No BTC data · state unknown</span>
            ) : (
              <span className={sideways.is_sideways ? "pill pill-gain" : "pill pill-loss"}>
                {sideways.is_sideways ? "SIDEWAYS · Favorable for ATM Straddle" : "TRENDING · Exercise Caution"}
              </span>
            )
          }
        />
        <dl className="kpis">
          <div>
            <dt>BTC Spot</dt>
            <dd>
              {fmtUsd(sideways.btc_spot_usd)}
              <small>Recent move: {sideways.recent_move_pct}% ({sideways.samples} samples)</small>
            </dd>
          </div>
          <div>
            <dt>ATM Strike</dt>
            <dd>
              {sideways.atm_strike != null ? fmtUsd(sideways.atm_strike) : "—"}
              <small>Nearest Call + Put hedge strike</small>
            </dd>
          </div>
          <div>
            <dt>Combined ATM Straddle</dt>
            <dd>
              {fmtUsd(sideways.atm_straddle_mark_usd)}
              <small>Mark price (1 Call + 1 Put)</small>
            </dd>
          </div>
          <div>
            <dt>Balance Protection</dt>
            <dd>
              {p.balance_protection_enabled
                ? p.balance_protection_max_loss_unit === "percent"
                  ? `-${p.balance_protection_max_loss_usd || "10"}% Day`
                  : `-$${p.balance_protection_max_loss_usd || "50"}`
                : "Off"}
              <small>
                {p.balance_protection_enabled && p.balance_protection_trailing_enabled
                  ? p.balance_protection_locked_floor_usd != null
                    ? `Trailing active · Floor +$${p.balance_protection_locked_floor_usd.toFixed(2)}`
                    : `Trail at +$${p.balance_protection_trail_activation_usd || "15"} · Lock +$${p.balance_protection_breakeven_profit_usd || "2"}`
                  : p.delta_configured
                    ? "Delta key ready"
                    : "Add Delta key in Profile"}
              </small>
            </dd>
          </div>
        </dl>
      </section>
      )}

      {view === "review" && <section className="panel">
        <SectionHeading
          title="AI trade advisor"
          description="Analyzes your saved PostgreSQL trade history, mistakes, active positions (HOLD / CLOSE), account growth plan, and strategy confidence."
          action={
            !p.nvidia_nim_configured && onOpenAiSettings ? (
              <button type="button" className="secondary" onClick={onOpenAiSettings}>
                <Icon name="key" width="14" height="14" /> Configure NIM Key
              </button>
            ) : undefined
          }
        />
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            aiMut.mutate(question);
          }}
        >
          <div className="actions spread" style={{ flexWrap: "wrap", gap: "10px" }}>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              aria-label="Question for the trade advisor"
              placeholder="Optional: ask AI about your current straddle, sideways timing, or mistakes…"
              style={{ flex: "1 1 260px" }}
            />
            <button type="submit" disabled={aiMut.isPending}>
              <Icon name="sparkles" width="15" height="15" />{" "}
              {aiMut.isPending ? "Analyzing Account & DB Trades…" : "Run AI Account & Trade Audit"}
            </button>
            {insights && (
              <button type="button" className="secondary" onClick={() => setAiModalOpen(true)}>
                View Last AI Report
              </button>
            )}
          </div>
        </form>

        {aiMut.isError && (
          <Notice kind="error">
            {requestError(aiMut.error, "Could not generate AI insights.")}
          </Notice>
        )}
      </section>}

      {aiModalOpen && insights && (
        <div className="modal-backdrop">
          <button type="button" className="modal-dismiss" tabIndex={-1} aria-label="Dismiss report" onClick={closeAiModal} />
          <section ref={aiDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="dash-ai-title">
            <header className="modal-head">
              <div>
                <h2 id="dash-ai-title" className="ai-modal-title">
                  <Icon name="sparkles" width="20" height="20" />
                  <span>{insights.overall_verdict}</span>
                </h2>
                <p className="hint">
                  Model: {insights.model} · Confidence: <strong>{insights.confidence}</strong> · Advisory only (never executes trades)
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close AI report" onClick={() => setAiModalOpen(false)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <div className="stack">
              {insights.summary && <Notice kind="info">{insights.summary}</Notice>}

              {insights.active_trade_decisions.length > 0 && (
                <div className="ai-section">
                  <h3>Active Trade Decisions (Hold / Close)</h3>
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Symbol / Scope</th>
                          <th>Action</th>
                          <th>Confidence</th>
                          <th>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {insights.active_trade_decisions.map((dec, i) => (
                          <tr key={`${dec.symbol}-${i}`}>
                            <td><strong>{dec.symbol}</strong></td>
                            <td>
                              <span className={dec.action === "CLOSE" ? "pill pill-loss" : dec.action === "HOLD" ? "pill pill-gain" : "pill"}>
                                {dec.action}
                              </span>
                            </td>
                            <td>{dec.confidence}</td>
                            <td style={{ whiteSpace: "normal" }}>{dec.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="ai-two-col">
                <div className="panel ai-section" style={{ padding: "14px" }}>
                  <h3>How to Grow This Account</h3>
                  <ul className="ai-list">
                    {insights.account_growth_plan.map((item, i) => <li key={i}>{item}</li>)}
                  </ul>
                </div>
                <div className="panel ai-section" style={{ padding: "14px" }}>
                  <h3>Mistakes in Previous Trades (DB)</h3>
                  <ul className="ai-list">
                    {insights.trade_mistakes.map((item, i) => <li key={i}>{item}</li>)}
                  </ul>
                </div>
              </div>

              {insights.strategy_recommendations.length > 0 && (
                <div className="ai-section">
                  <h3>AI Recommended Strategies &amp; Confidence</h3>
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Strategy</th>
                          <th>Confidence</th>
                          <th>Best Window (IST)</th>
                          <th>Rationale</th>
                        </tr>
                      </thead>
                      <tbody>
                        {insights.strategy_recommendations.map((s, i) => (
                          <tr key={`${s.name}-${i}`}>
                            <td><strong>{s.name}</strong></td>
                            <td>
                              <span className={s.confidence_pct >= 70 ? "pill pill-gain" : "pill"}>
                                {s.confidence_pct}% ({s.confidence_label})
                              </span>
                            </td>
                            <td>{s.best_window_ist}</td>
                            <td style={{ whiteSpace: "normal" }}>{s.rationale}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {insights.next_steps.length > 0 && (
                <div className="panel ai-section" style={{ padding: "14px" }}>
                  <h3>Recommended Next Steps</h3>
                  <ul className="ai-list">
                    {insights.next_steps.map((step, i) => <li key={i}>{step}</li>)}
                  </ul>
                </div>
              )}

              <div className="actions end" style={{ borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={aiMut.isPending}
                  onClick={() => aiMut.mutate(question)}
                >
                  <Icon name="refresh" width="14" height="14" /> {aiMut.isPending ? "Refreshing…" : "Re-run Audit"}
                </button>
                <button type="button" onClick={() => setAiModalOpen(false)}>
                  Close
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {view === "review" && <CollapsiblePanel
        title={`Saved trade history (${stats.total_saved_trades})`}
        description="Automatically synced from Delta Exchange into PostgreSQL and passed to your AI Coach."
        defaultOpen={true}
      >
        {stats.recent_trades.length === 0 ? (
          <DataState
            title="No trades saved yet"
            detail="Once your Delta Exchange API key is active and synced, all historical fills and P&L are stored here."
          />
        ) : (
          <>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <SortTh label="Date (IST)" sortKey="date" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} />
                  <SortTh label="Symbol" sortKey="symbol" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} />
                  <SortTh label="Side" sortKey="side" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} />
                  <SortTh label="Size" sortKey="size" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} num />
                  <SortTh label="Gross P&L" sortKey="gross" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} num />
                  <SortTh label="Fees" sortKey="fees" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} num />
                  <SortTh label="Net P&L" sortKey="net" sort={recentTradesTable.sort} onSort={recentTradesTable.toggleSort} num />
                </tr>
              </thead>
              <tbody>
                {recentTradesTable.pagedRows.map((t, i) => (
                  <tr key={`${t.symbol}-${i}`}>
                    <td>{t.trade_date_ist || "—"}</td>
                    <td><strong>{t.symbol}</strong></td>
                    <td><span className={t.side === "sell" ? "loss" : "gain"}>{t.side.toUpperCase()}</span></td>
                    <td className="num">{t.size}</td>
                    <td className={["num", toneClass(t.gross_pnl_usd)].join(" ")}>{fmtUsd(t.gross_pnl_usd, true, hideBalances)}</td>
                    <td className="num">{fmtUsd(t.fees_usd, false, hideBalances)}</td>
                    <td className={["num", toneClass(t.net_pnl_usd)].join(" ")}>
                      <strong>{fmtUsd(t.net_pnl_usd, true, hideBalances)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={recentTradesTable.page}
            totalPages={recentTradesTable.totalPages}
            totalRows={recentTradesTable.totalRows}
            pageSize={recentTradesTable.pageSize}
            onPageChange={recentTradesTable.setPage}
            onPageSizeChange={recentTradesTable.setPageSize}
          />
          </>
        )}
      </CollapsiblePanel>}
    </div>
  );
}
