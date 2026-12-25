import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { UserProfile } from "../api/authApi";
import { getActiveTrades, getPortfolioOverview } from "../api/portfolioApi";
import { DataError, DataState, Notice } from "../components/ui/Workspace";
import { formatMoney } from "../utils/finance";
import { Icon } from "../components/ui/Icon";
import { Avatar, Bento, Empty, Gauge, HeroCard, KpiCard, Money, PageHero, Panel, Pill, Row, Rows, ThinBars, todayLine } from "../design/Glass";
import "../design/pages/risk.css";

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

  const protectionOn = Boolean(user?.balance_protection_enabled);
  const hardSl = user?.balance_protection_max_loss_unit === "percent"
    ? `-${user?.balance_protection_max_loss_usd || "10"}% Day Capital`
    : `-${amount(Number(user?.balance_protection_max_loss_usd || 50), "USD")}`;
  const trail = user?.balance_protection_trailing_enabled ? `Trail +$${user.balance_protection_trail_activation_usd || "15"}` : null;
  const kicker = <>{todayLine()} · Live Greeks, margin and guardrails</>;
  const configure = (
    <Link className="button g-btn-glass" to="/profile?section=protection">
      <Icon name="shield" width="15" height="15" /> Configure protection
    </Link>
  );

  if (!hasDelta) {
    return (
      <div className="g-page">
        <PageHero actions={<AiAdvisorControl module="risk" getContext={() => ({exchange_configured: false})} />} kicker={kicker} title="Portfolio risk center" subtitle="Live Greeks, margin utilization, expiry concentration, and portfolio protection guardrails." />
        <Panel>
          <Empty
            icon="key"
            title="Delta Exchange India API not connected"
            detail="Connect your Delta Exchange India API key in Settings & Protection to monitor live portfolio risk."
            action={<Link className="button secondary" to="/profile?section=delta">Open Settings &amp; Protection</Link>}
          />
        </Panel>
      </div>
    );
  }

  const summary = overview.data?.summary;
  const loaded = !(active.isError || overview.isError || overview.isPending || active.isPending);
  const util = summary?.margin_utilization_pct ?? null;
  const allGreeks = positions.every(p => p.greeks);

  return (
    <div className="g-page risk-page">
      <PageHero
        kicker={kicker}
        title="Portfolio risk center"
        subtitle="Centralized live Greeks, margin utilization, expiry concentration, spot shock scenarios, and Balance Protection guardrails."
        actions={<>
          <AiAdvisorControl module="risk" getContext={() => ({
            view, loaded, complete_greeks: allGreeks, margin_used_pct: util, positions: positions.length,
            protection: user?.balance_protection_enabled, exposure: loaded ? riskSummary : undefined, spotShocks,
          })} />
          {configure}
          {loaded && (
            <WorkspaceViews label="Risk analysis" value={view} onChange={setView}
              options={[{ value: "exposure", label: "Position exposure" }, { value: "scenarios", label: "Stress scenarios" }]} />
          )}
        </>}
        strip={[
          { icon: "activity", label: "BTC spot", value: spotUsd != null ? amount(spotUsd, "USD") : "—" },
          { ring: util != null ? util / 100 : 0, label: "Margin used", value: util != null ? `${util.toFixed(1)}%` : "—" },
          { icon: "shield", label: "Protection", value: protectionOn ? "Armed" : "Off" },
        ]}
        aside={loaded ? (
          <HeroCard
            live
            label="Combined unrealized P&L"
            tag="USD"
            value={<Money value={riskSummary.totalUpnl} signed masked={hidden} />}
            delta={<Pill tone="accent">{positions.length} open positions</Pill>}
            foot={<>Blocked {summary ? amount(summary.blocked_margin_usd, "USD") : "—"} · Avail {summary ? amount(summary.available_balance_usd, "USD") : "—"}</>}
          />
        ) : undefined}
      />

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
        <strong>App-managed protection vs exchange orders:</strong> Portfolio Balance Protection evaluates net L2 exit P&amp;L every 250 ms server-side and submits market reduce-only orders when triggered; extreme price gaps, thin books, or network outages can cause fills beyond the configured floor. Use exchange-native stop-limit orders on Delta for broker-side triggers.
      </Notice>

      <Bento cols="minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)">
        <KpiCard
          title="Margin utilization"
          icon="pie"
          viz={<Gauge value={util != null ? util / 100 : null} label={`Margin utilization ${util != null ? util.toFixed(1) : "unknown"}%`} />}
          value={util != null ? `${util.toFixed(1)}%` : "—"}
          foot={<>Blocked {summary ? amount(summary.blocked_margin_usd, "USD") : "—"} · Avail {summary ? amount(summary.available_balance_usd, "USD") : "—"}</>}
        />
        <KpiCard
          title="Reported position Greeks"
          icon="target"
          viz={
            <ul className="g-legend risk-greeks">
              <li><i className="is-gain" />Theta <b>{riskSummary.netTheta.toFixed(2)}</b></li>
              <li><i />Vega <b>{riskSummary.netVega.toFixed(2)}</b></li>
              <li><i />Gamma <b>{riskSummary.netGamma.toFixed(5)}</b></li>
            </ul>
          }
          value={allGreeks ? `Δ ${riskSummary.netDelta.toFixed(3)}` : "Partial coverage"}
          foot={`Net across ${positions.length} open positions`}
        />
        <KpiCard
          title="Balance protection"
          icon="shield"
          tone={protectionOn ? "gain" : "neutral"}
          viz={
            <div className="risk-pills">
              <Pill tone={protectionOn ? "gain" : "neutral"}>Hard SL {hardSl}</Pill>
              {trail && <Pill tone="accent">{trail}</Pill>}
            </div>
          }
          value={protectionOn ? "Rule enabled" : "Disabled"}
          foot={<Link to="/profile?section=protection">Configure protection</Link>}
        />
      </Bento>


      {view === "exposure" && (
        <Bento cols="minmax(0, 1.2fr) minmax(0, 1fr)">
          <Panel id="risk-margin-expiry" title="Margin by expiry" subtitle="Blocked margin grouped by contract expiry">
            {hidden ? (
              <Empty icon="eyeOff" title="Balances are hidden" detail="Turn off masking in the top bar to see the margin chart." />
            ) : riskSummary.expiries.length ? (
              <ThinBars
                data={riskSummary.expiries.map((row) => ({ label: row.expiry, value: row.margin, detail: `${row.count} ${row.count === 1 ? "position" : "positions"}` }))}
                format={(value) => amount(value, "USD")}
                height={200}
              />
            ) : (
              <Empty icon="layers" title="No margin blocked" detail="Open positions will chart here by expiry." />
            )}
          </Panel>
          <Panel id="risk-expiry" title="Exposure by expiry" subtitle="Net Delta, unrealized P&L, and margin by contract expiry">
            {riskSummary.expiries.length === 0 ? (
              <Empty icon="layers" title="No open positions" detail="Open positions will appear here grouped by expiry." />
            ) : (
              <Rows label="Exposure by expiry">
                {riskSummary.expiries.map((row) => (
                  <Row
                    key={row.expiry}
                    lead={<span className="g-chip-icon" aria-hidden="true"><Icon name="calendar" width="15" height="15" /></span>}
                    title={row.expiry}
                    meta={`${row.count} ${row.count === 1 ? "leg" : "legs"} · Net Δ ${row.netDelta.toFixed(3)} · Margin ${amount(row.margin, "USD")}`}
                  >
                    <b className={row.upnl >= 0 ? "is-gain" : "is-loss"}>{amount(row.upnl, "USD")}</b>
                  </Row>
                ))}
              </Rows>
            )}
          </Panel>
        </Bento>
      )}

      {view === "scenarios" && (
        <Bento cols="minmax(0, 1fr) minmax(0, 1.2fr)">
          <Panel id="risk-scenario-chart" title="Projected BTC scenario P&L" subtitle="Estimated P&L change from spot shocks">
            {hidden ? (
              <Empty icon="eyeOff" title="Balances are hidden" detail="Turn off masking in the top bar to see the scenario chart." />
            ) : spotShocks.length ? (
              <ThinBars
                data={spotShocks.map((shock) => ({ label: `${shock.pct > 0 ? "+" : ""}${shock.pct}% spot move`, value: shock.estPnlChange }))}
                format={(value) => amount(value, "USD", undefined, true)}
                height={200}
                axisLabels={spotShocks.map((s) => `${s.pct > 0 ? "+" : ""}${s.pct}%`)}
              />
            ) : (
              <Empty icon="activity" title="BTC scenario unavailable" detail="Requires a BTC spot quote and BTC options with position Greeks." />
            )}
          </Panel>
          <Panel id="risk-shocks" title="BTC spot shock scenarios" subtitle="Delta + Gamma approximation from current portfolio Greeks">
            {spotShocks.length === 0 ? (
              <Empty icon="activity" title="BTC scenario unavailable" detail="Requires a BTC spot quote and a portfolio of BTC options with position Greeks." />
            ) : (
              <div className="scroll">
                <table className="data-table mobile-cards">
                  <thead>
                    <tr>
                      <th scope="col">Spot move</th>
                      <th scope="col" className="num">Shocked BTC</th>
                      <th scope="col" className="num">Est. P&amp;L Δ</th>
                      <th scope="col" className="num">Projected UPNL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spotShocks.map((s) => (
                      <tr key={s.pct}>
                        <td data-label="Spot move"><Pill tone={s.pct === 0 ? "accent" : s.pct > 0 ? "gain" : "loss"} dot={false}>{s.pct > 0 ? `+${s.pct}%` : `${s.pct}%`}</Pill></td>
                        <td data-label="Shocked BTC" className="num">{amount(s.shockedSpot, "USD")}</td>
                        <td data-label="Est. P&amp;L Δ" className={`num ${s.estPnlChange >= 0 ? "pos" : "neg"}`}>{amount(s.estPnlChange, "USD")}</td>
                        <td data-label="Projected UPNL" className={`num ${s.estTotalUpnl >= 0 ? "pos" : "neg"}`}>{amount(s.estTotalUpnl, "USD")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </Bento>
      )}

      {view === "exposure" && positions.length > 0 && (
        <Panel
          id="risk-positions"
          title={`Active positions & entry context (${positions.length})`}
          subtitle="Execution time (IST), BTC spot at entry, and time left to expiry"
        >
          <Rows label="Active positions">
            {positions.map((pos) => (
              <Row
                key={pos.symbol}
                lead={<Avatar name={pos.symbol.startsWith("P-") ? "P" : pos.symbol.startsWith("C-") ? "C" : pos.symbol} />}
                title={pos.symbol}
                meta={<>
                  {pos.abs_size} lots · {pos.entry_time_ist || "—"} · Entry BTC{" "}
                  {pos.entry_spot_usd != null ? `$${pos.entry_spot_usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                  {" "}· {pos.expiry_remaining || (pos.minutes_to_expiry != null ? `${pos.minutes_to_expiry}m` : "—")} left
                </>}
              >
                <Pill tone={pos.side === "short" ? "loss" : "gain"}>{pos.side === "short" ? "Short" : "Long"}</Pill>
                <b className={pos.unrealized_pnl_usd >= 0 ? "is-gain" : "is-loss"}>{amount(pos.unrealized_pnl_usd, "USD")}</b>
              </Row>
            ))}
          </Rows>
        </Panel>
      )}
      </>
      )}
    </div>
  );
}
