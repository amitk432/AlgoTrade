import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  fetchDashboardAiInsights,
  getDashboardSummary,
  type DashboardAiInsights,
} from "../api/dashboardApi";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { CollapsiblePanel, DataState, Notice, SectionHeading, requestError } from "../components/ui/Workspace";

function fmtUsd(val: number | null | undefined, signed = false, masked = false): string {
  if (masked) return "••••••";
  if (val == null || Number.isNaN(val)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(val);
}

function toneClass(val: number | null | undefined): string {
  if (val == null || val === 0) return "";
  return val > 0 ? "gain" : "loss";
}

export default function DashboardPage({ onOpenKeys }: { onOpenKeys?: () => void }) {
  const [question, setQuestion] = useState("");
  const [insights, setInsights] = useState<DashboardAiInsights | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);

  useEffect(() => {
    if (!aiModalOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setAiModalOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [aiModalOpen]);
  const [hideBalances, setHideBalances] = useState<boolean>(() => {
    try {
      return localStorage.getItem("portfolio_hide_balances") === "1";
    } catch {
      return false;
    }
  });

  function toggleHideBalances() {
    setHideBalances((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("portfolio_hide_balances", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  const summary = useQuery({
    queryKey: ["dashboard-summary"],
    queryFn: getDashboardSummary,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: 1,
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
      <Notice kind="error">
        {requestError(summary.error, "Could not load dashboard summary.")}
      </Notice>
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
          <h1>Welcome, {p.name || "Trader"}</h1>
          <p className="hint">
            Account overview, persisted trade history, BTC sideways hedge readiness, and AI portfolio coaching.
          </p>
        </div>
        <div className="portfolio-toolbar">
          <span className={d.delta_active ? "pill pill-gain" : "pill"}>
            {d.delta_active ? `Delta Active · ${p.delta_key_hint ?? "Connected"}` : p.delta_configured ? "Delta Key Issue" : "No Delta Key"}
          </span>
          <span className={p.balance_protection_enabled ? "pill pill-gain" : "pill"}>
            {p.balance_protection_enabled
              ? `Protection -$${p.balance_protection_max_loss_usd || "50"}${
                  p.balance_protection_trailing_enabled
                    ? ` · Trail +$${p.balance_protection_trail_activation_usd || "15"}`
                    : ""
                }`
              : "Protection Off"}
          </span>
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

      {d.delta_error && (
        <Notice kind="error">
          Delta Exchange sync warning: {d.delta_error}
        </Notice>
      )}

      <section className="panel">
        <SectionHeading
          title="Account &amp; Trading Snapshot"
          description={`${p.email || "Workspace Operator"} · Timezone ${p.timezone} · ${d.backtests_count} saved backtests · ${stats.total_saved_trades} trades synced in DB.`}
          action={
            <div className="actions">
              <Link to="/portfolio/active" className="button secondary">
                Open Portfolio
              </Link>
              <Link to="/algo-trade" className="button">
                Open Algo Trade
              </Link>
            </div>
          }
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
            <dt>Active Trades P&amp;L</dt>
            <dd className={toneClass(snap.unrealized_pnl_usd)}>
              {fmtUsd(snap.unrealized_pnl_usd, true, hideBalances)}
              <small>{snap.open_positions_count} open position{snap.open_positions_count === 1 ? "" : "s"}</small>
            </dd>
          </div>
          <div>
            <dt>Saved DB Trades ({stats.sampled_trades})</dt>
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
      </section>

      <section className="protection-card" aria-label="Portfolio Protection Status">
        <div className="protection-card-head">
          <div className="protection-card-title">
            <Icon name="shield" width="18" height="18" />
            <span>Portfolio Protection</span>
          </div>
          <span className={p.balance_protection_enabled ? "pill pill-gain" : "pill"}>
            {p.balance_protection_enabled ? "Monitoring (10s)" : "Disabled"}
          </span>
        </div>
        <div className="protection-metrics">
          <div>
            <div className="protection-metric-label">Peak P&amp;L</div>
            <div className="protection-metric-val gain">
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
                  ? `-$${p.balance_protection_max_loss_usd || "50"}`
                  : "—"}
            </div>
          </div>
          <div>
            <div className="protection-metric-label">Current P&amp;L</div>
            <div className={`protection-metric-val ${toneClass(snap.unrealized_pnl_usd)}`}>
              {fmtUsd(snap.unrealized_pnl_usd, true, hideBalances)}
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
      </section>

      <section className="panel">
        <SectionHeading
          title="BTC Sideways &amp; Hedge Window Monitor"
          description="Tracks recent BTC range to spot sideways windows ideal for selling both ATM Call &amp; Put legs."
          action={
            <span className={sideways.is_sideways ? "pill pill-gain" : "pill pill-loss"}>
              {sideways.is_sideways ? "SIDEWAYS · Favorable for ATM Straddle" : "TRENDING · Exercise Caution"}
            </span>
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
              {p.balance_protection_enabled ? `-$${p.balance_protection_max_loss_usd || "50"}` : "Off"}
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

      <section className="panel">
        <SectionHeading
          title="AI Account Coach &amp; Trade Advisor (NVIDIA NIM)"
          description="Analyzes your saved PostgreSQL trade history, mistakes, active positions (HOLD / CLOSE), account growth plan, and strategy confidence."
          action={
            !p.nvidia_nim_configured && onOpenKeys ? (
              <button type="button" className="secondary" onClick={onOpenKeys}>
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
      </section>

      {aiModalOpen && insights && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setAiModalOpen(false); }}>
          <section className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="dash-ai-title">
            <header className="modal-head">
              <div>
                <h2 id="dash-ai-title" className="ai-modal-title">
                  <Icon name="sparkles" width="20" height="20" />
                  <span>{insights.overall_verdict}</span>
                </h2>
                <p className="hint">
                  Model: {insights.model} · Confidence: <strong>{insights.confidence}</strong>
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

      <CollapsiblePanel
        title={`Saved Trade History in DB (${stats.total_saved_trades})`}
        description="Automatically synced from Delta Exchange into PostgreSQL and passed to your AI Coach."
        defaultOpen={false}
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
      </CollapsiblePanel>
    </div>
  );
}
