import { DataScene } from "../components/visuals/DataScene";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { UserProfile } from "../api/authApi";
import { getActiveTrades, getPortfolioOverview } from "../api/portfolioApi";
import { DataError, DataState, Notice, SectionHeading } from "../components/ui/Workspace";
import { formatMoney } from "../utils/finance";

export default function PortfolioRiskPage({ user }: { user: UserProfile | null }) {
  const [view, setView] = useState<"exposure" | "scenarios">("exposure");
  const [hidden] = useBalanceVisibility();
  const amount = (value: number, currency: "USD", rate?: number, signed?: boolean) => hidden ? "••••••" : formatMoney(value, currency, rate, signed);
  const hasDelta = Boolean(user?.delta_configured);

  const overview = useQuery({
    queryKey: ["portfolio-overview"],
    queryFn: () => getPortfolioOverview(),
    enabled: hasDelta,
    retry: 1,
    staleTime: 30_000,
  });

  const active = useQuery({
    queryKey: ["portfolio-active"],
    queryFn: getActiveTrades,
    enabled: hasDelta,
    retry: 1,
    refetchInterval: 2_000,
    refetchIntervalInBackground: false,
  });

  const positions = active.data?.positions ?? [];
  const spotUsd = active.data?.btc_spot_usd ?? overview.data?.btc_spot_usd ?? null;

  const riskSummary = useMemo(() => {
    let netDelta = 0;
    let netGamma = 0;
    let netTheta = 0;
    let netVega = 0;
    let totalUpnl = 0;
    let totalMargin = 0;
    const byExpiry = new Map<string, { expiry: string; count: number; netDelta: number; upnl: number; margin: number }>();

    for (const p of positions) {
      const g = p.greeks;
      if (g) {
        netDelta += g.delta ?? 0;
        netGamma += g.gamma ?? 0;
        netTheta += g.theta ?? 0;
        netVega += g.vega ?? 0;
      }
      totalUpnl += p.unrealized_pnl_usd ?? 0;
      totalMargin += p.margin_usd ?? 0;

      const exp = p.expiry_date || "Perpetual / Spot";
      const cur = byExpiry.get(exp) ?? { expiry: exp, count: 0, netDelta: 0, upnl: 0, margin: 0 };
      cur.count += 1;
      cur.netDelta += g?.delta ?? 0;
      cur.upnl += p.unrealized_pnl_usd ?? 0;
      cur.margin += p.margin_usd ?? 0;
      byExpiry.set(exp, cur);
    }

    return {
      netDelta,
      netGamma,
      netTheta,
      netVega,
      totalUpnl,
      totalMargin,
      expiries: Array.from(byExpiry.values()).sort((a, b) => a.expiry.localeCompare(b.expiry)),
    };
  }, [positions]);

  const spotShocks = useMemo(() => {
    if (!spotUsd || !positions.length || !positions.every(p => p.greeks && /^(C|P)-BTC-/.test(p.symbol))) return [];
    const pcts = [-5, -2, -1, 0, 1, 2, 5];
    return pcts.map((pct) => {
      const dS = spotUsd * (pct / 100);
      const shockedSpot = spotUsd + dS;
      const estPnlDelta =
        riskSummary.netDelta * dS + 0.5 * riskSummary.netGamma * dS * dS;
      return {
        pct,
        shockedSpot,
        estPnlChange: estPnlDelta,
        estTotalUpnl: riskSummary.totalUpnl + estPnlDelta,
      };
    });
  }, [spotUsd, riskSummary, positions]);

  if (!hasDelta) {
    return (
      <div className="stack">
        <div className="mode-bar">
          <div>
            <h1>Portfolio Risk Center</h1>
            <p className="hint">Live Greeks, margin utilization, expiry concentration, and portfolio protection guardrails.</p>
          </div>
        </div>
        <DataState
          kind="empty"
          title="Delta Exchange India API not connected"
          detail="Connect your Delta Exchange India API key in Settings & Protection to monitor live portfolio risk."
          action={<Link className="button secondary" to="/profile?section=delta">Open Settings &amp; Protection</Link>}
        />
      </div>
    );
  }

  const summary = overview.data?.summary;

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Portfolio Risk Center</h1>
          <p className="hint">Centralized live Greeks, margin utilization, expiry concentration, spot shock scenarios, and Balance Protection guardrails.</p>
        </div>
        <div className="actions">
          {spotUsd != null && <span className="status-pill">BTC Spot {amount(spotUsd, "USD")}</span>}
          <Link className="button secondary" to="/profile?section=protection">Configure Protection</Link>
        </div>
      </div>

      {(overview.isError || active.isError) && (
        <DataError
          error={overview.error ?? active.error}
          retry={() => { void overview.refetch(); void active.refetch(); }}
          title="Failed to load portfolio risk metrics"
        />
      )}

      {/* Never show $0 exposure while positions load: on a risk page that reads as "flat". */}
      {active.isError || overview.isError ? null : overview.isPending || active.isPending ? (
        <DataState kind="loading" title="Loading live positions and margin…" />
      ) : (
      <>
      <Notice kind="info">
        <strong>App-Managed Protection vs Exchange Orders:</strong> Portfolio Balance Protection evaluates net L2 exit P&amp;L every 250 ms server-side and submits market reduce-only orders when triggered; extreme price gaps, thin books, or network outages can cause fills beyond the configured floor. Use exchange-native stop-limit orders on Delta for broker-side triggers.
      </Notice>

      <section className="panel">
        <SectionHeading title="Portfolio Risk Snapshot" description="Aggregated across all open Delta Exchange India positions (10s live refresh)." />
        <dl className="kpis">
          <div>
            <dt>Combined Unrealized P&amp;L</dt>
            <dd className={riskSummary.totalUpnl >= 0 ? "pos" : "neg"}>
              {amount(riskSummary.totalUpnl, "USD", undefined, true)}
              <small>{positions.length} open positions</small>
            </dd>
          </div>
          <div>
            <dt>Margin Utilization</dt>
            <dd>
              {summary?.margin_utilization_pct != null ? `${summary.margin_utilization_pct.toFixed(1)}%` : "—"}
              <small>
                Blocked {summary ? amount(summary.blocked_margin_usd, "USD") : "—"} · Avail {summary ? amount(summary.available_balance_usd, "USD") : "—"}
              </small>
            </dd>
          </div>
          <div>
            <dt>Reported position Greeks</dt>
            <dd>
              {positions.every(p => p.greeks) ? `Δ ${riskSummary.netDelta.toFixed(3)}` : "Partial coverage"}
              <small>Θ {riskSummary.netTheta.toFixed(2)} · ν {riskSummary.netVega.toFixed(2)} · Γ {riskSummary.netGamma.toFixed(5)}</small>
            </dd>
          </div>
          <div>
            <dt>Balance Protection</dt>
            <dd className={user?.balance_protection_enabled ? "pos" : ""}>
              {user?.balance_protection_enabled ? "Rule enabled" : "Disabled"}
              <small>
                Hard SL{" "}
                {user?.balance_protection_max_loss_unit === "percent"
                  ? `-${user?.balance_protection_max_loss_usd || "10"}% Day Capital`
                  : `-${amount(Number(user?.balance_protection_max_loss_usd || 50), "USD")}`}
                {user?.balance_protection_trailing_enabled
                  ? ` · Trail +$${user.balance_protection_trail_activation_usd || "15"}`
                  : ""}
              </small>
            </dd>
          </div>
        </dl>
      </section>

      <WorkspaceViews label="Risk analysis" value={view} onChange={setView}
        options={[{ value: "exposure", label: "Position exposure" }, { value: "scenarios", label: "Stress scenarios" }]} />
      <div className="stack">
        {view === "exposure" && !hidden && (
          <DataScene title="Margin by expiry" playback={false} description="Explore the blocked margin grouped by contract expiry."
            points={riskSummary.expiries.map((row) => ({ label: row.expiry, value: row.margin, detail: `${row.count} ${row.count === 1 ? "position" : "positions"}` }))}
            format={(value) => amount(value, "USD")}
          />
        )}
        {view === "exposure" && <section className="panel">
          <SectionHeading title="Exposure by Expiry" description="Net Delta, Unrealized P&L, and Margin grouped by contract expiry." />
          {riskSummary.expiries.length === 0 ? (
            <DataState kind="empty" title="No open positions" detail="Open positions will appear here grouped by expiry." />
          ) : (
            <div className="scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Expiry</th>
                    <th className="num">Legs</th>
                    <th className="num">Net Δ</th>
                    <th className="num">Margin</th>
                    <th className="num">UPNL</th>
                  </tr>
                </thead>
                <tbody>
                  {riskSummary.expiries.map((row) => (
                    <tr key={row.expiry}>
                      <td><strong>{row.expiry}</strong></td>
                      <td className="num">{row.count}</td>
                      <td className="num">{row.netDelta.toFixed(3)}</td>
                      <td className="num">{amount(row.margin, "USD")}</td>
                      <td className={`num ${row.upnl >= 0 ? "pos" : "neg"}`}>{amount(row.upnl, "USD")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>}

        {view === "scenarios" && !hidden && (
          <DataScene title="Projected BTC scenario P&L" playback={false} description="Compare estimated P&L changes from spot shocks using the current portfolio Greeks."
            points={spotShocks.map((shock) => ({ label: `${shock.pct > 0 ? "+" : ""}${shock.pct}% spot move`, value: shock.estPnlChange }))}
            format={(value) => amount(value, "USD", undefined, true)}
          />
        )}
        {view === "scenarios" && <section className="panel">
          <SectionHeading title="BTC Spot Shock Scenarios" description="First/second-order Delta + Gamma approximation from current portfolio Greeks." />
          {spotShocks.length === 0 ? (
            <DataState kind="empty" title="BTC scenario unavailable" detail="Requires a BTC spot quote and a portfolio of BTC options with position Greeks." />
          ) : (
            <div className="scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Spot Move</th>
                    <th className="num">Shocked BTC</th>
                    <th className="num">Est. P&amp;L Δ</th>
                    <th className="num">Projected UPNL</th>
                  </tr>
                </thead>
                <tbody>
                  {spotShocks.map((s) => (
                    <tr key={s.pct}>
                      <td><strong>{s.pct > 0 ? `+${s.pct}%` : `${s.pct}%`}</strong></td>
                      <td className="num">{amount(s.shockedSpot, "USD")}</td>
                      <td className={`num ${s.estPnlChange >= 0 ? "pos" : "neg"}`}>{amount(s.estPnlChange, "USD")}</td>
                      <td className={`num ${s.estTotalUpnl >= 0 ? "pos" : "neg"}`}>{amount(s.estTotalUpnl, "USD")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>}
      </div>

      {view === "exposure" && positions.length > 0 && (
        <section className="panel">
          <SectionHeading
            title={`Active Positions & Entry Context (${positions.length})`}
            description="Execution timestamp (IST), BTC spot at entry, and remaining time to contract expiry."
          />
          <div className="scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Contract</th>
                  <th>Side</th>
                  <th className="num">Lots</th>
                  <th>Executed (IST)</th>
                  <th className="num">Entry BTC</th>
                  <th>Expiry Left</th>
                  <th className="num">Unrealized P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((pos) => (
                  <tr key={pos.symbol}>
                    <td><strong>{pos.symbol}</strong></td>
                    <td><span className={pos.side === "short" ? "pill pill-loss" : "pill pill-gain"}>{pos.side.toUpperCase()}</span></td>
                    <td className="num">{pos.abs_size}</td>
                    <td className="mono">{pos.entry_time_ist || "—"}</td>
                    <td className="num mono">
                      {pos.entry_spot_usd != null ? `$${pos.entry_spot_usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                    </td>
                    <td>{pos.expiry_remaining || (pos.minutes_to_expiry != null ? `${pos.minutes_to_expiry}m` : "—")}</td>
                    <td className={`num ${pos.unrealized_pnl_usd >= 0 ? "pos" : "neg"}`}>
                      {amount(pos.unrealized_pnl_usd, "USD")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      </>
      )}
    </div>
  );
}
