import { cycleExitLabel } from "../design/statusReasons";
import { ModalBackdrop } from "../components/ui/ModalBackdrop";
import { OptionChainScene } from "../components/visuals/OptionChainScene";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { useCallback, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  fetchDashboardAiInsights,
  getDashboardSummary,
  type DashboardAiInsights,
} from "../api/dashboardApi";
import { getGoldOptionsChain } from "../api/goldApi";
import { listAlgos } from "../api/algoApi";
import { Icon } from "../components/ui/Icon";
import { DataState, Notice, requestError, useDialogA11y } from "../components/ui/Workspace";
import { formatMoney } from "../utils/finance";
import {
  Avatar, Bento, Delta, Empty, Gauge, HeroCard, KpiCard, MiniBars, Money, PageHero, Panel, Pill, Row, Rows,
  SegBar, Segmented, Sparkline, ThinBars, ViewAll, todayLine,
  Donut, StackedBars, Progress, ago, toneOf, type Tone,
} from "../design/Glass";

function fmtUsd(val: number | null | undefined, signed = false, masked = false): string {
  if (masked) return "••••••";
  return formatMoney(val, "USD", undefined, signed);
}

type Market = "btc" | "gold";

const DAY = 86_400_000;
const istDate = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
const istWeekday = (t: number) => (new Date(new Date(t).toLocaleString("en-US", { timeZone: "Asia/Kolkata" })).getDay() + 6) % 7; // Mon = 0, like the engine
const human = (v: string) => (v ? v.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Other");

function contractKind(symbol: string): string {
  const asset = symbol.includes("XAUT") ? "Gold" : symbol.includes("BTC") ? "BTC" : "Other";
  if (asset === "Other") return "Other";
  return `${asset} ${symbol.startsWith("P-") ? "puts" : symbol.startsWith("C-") ? "calls" : "futures"}`;
}

function logIcon(event: string) {
  const e = event.toLowerCase();
  if (/error|fail|reject/.test(e)) return "warning" as const;
  if (/exit|close|stop|tp|sl/.test(e)) return "flag" as const;
  if (/entry|enter|open|fill/.test(e)) return "zap" as const;
  if (/skip|wait|filter/.test(e)) return "clock" as const;
  return "activity" as const;
}
type Basis = "net" | "gross";

export default function DashboardPage({ onOpenAiSettings }: { onOpenAiSettings?: () => void }) {
  const [market, setMarket] = useState<Market>("btc");
  const [basis, setBasis] = useState<Basis>("net");
  const [pickedDay, setPickedDay] = useState<number | null>(null);
  const [question, setQuestion] = useState("");
  const [insights, setInsights] = useState<DashboardAiInsights | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const aiDialogRef = useRef<HTMLElement>(null);
  const closeAiModal = useCallback(() => setAiModalOpen(false), []);
  useDialogA11y(aiModalOpen && Boolean(insights), closeAiModal, aiDialogRef);
  const [hideBalances] = useBalanceVisibility();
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
    enabled: market === "gold",
    staleTime: 15_000,
    retry: false,
  });

  const algoData = useQuery({
    queryKey: ["algo-strategies"],
    queryFn: listAlgos,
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

  // Oldest -> newest closed trades that carry a P&L figure.
  const series = useMemo(() => {
    const trades = (summary.data?.trade_stats.recent_trades ?? []).filter((t) => t.net_pnl_usd != null).slice().reverse();
    return trades.map((t) => ({
      label: t.trade_date_ist ?? t.symbol,
      value: (basis === "net" ? t.net_pnl_usd : t.gross_pnl_usd) ?? 0,
      detail: t.symbol,
    }));
  }, [summary.data, basis]);

  if (summary.isPending) {
    return <DataState kind="loading" title="Loading your trading desk…" />;
  }

  if (summary.isError || !summary.data) {
    return (
      <div className="g-page">
        <PageHero title="Trading desk" />
        <Notice kind="error">{requestError(summary.error, "Could not load dashboard summary.")}</Notice>
        <div className="actions"><button onClick={() => void summary.refetch()}>Retry dashboard</button></div>
      </div>
    );
  }

  const d = summary.data;
  const p = d.profile;
  const snap = d.account_snapshot;
  const sideways = d.sideways_market;
  const stats = d.trade_stats;
  const algos = d.algo_summary;
  const closed = stats.wins + stats.losses;
  const winRate = stats.win_rate_pct;
  const last7 = series.slice(-7);
  let run = 0;
  const cumulative = series.map((s) => (run += s.value));
  const feeShare = stats.gross_pnl_usd ? Math.min(1, Math.abs(stats.fees_usd / stats.gross_pnl_usd)) : 0;
  const synced = new Date(summary.dataUpdatedAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
  const mask = hideBalances;

  // Algo cycles, grouped like the reference's pipeline stages.
  const strategies = algoData.data?.algos ?? [];
  const cycles = algoData.data?.cycles ?? [];
  const logs = algoData.data?.logs ?? [];
  const algoName = new Map(strategies.map((a) => [a.id, a.name]));
  const stageMap = new Map<string, { net: number; count: number }>();
  for (const c of cycles) {
    const key = cycleExitLabel(c) ?? "Open";
    const g = stageMap.get(key) ?? { net: 0, count: 0 };
    g.net += c.net_pnl_usd ?? 0;
    g.count += 1;
    stageMap.set(key, g);
  }
  const stages = [...stageMap.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 5);
  const stageMax = Math.max(1, ...stages.map(([, g]) => g.count));

  // Trading activity: wins / losses per IST day for the last 14 days.
  const now = Date.now();
  const days = Array.from({ length: 14 }, (_, i) => istDate(now - (13 - i) * DAY));
  const perDay = new Map(days.map((k) => [k, { wins: 0, losses: 0 }]));
  for (const t of stats.recent_trades) {
    const k = (t.trade_date_ist ?? "").slice(0, 10);
    const b = perDay.get(k);
    if (!b || t.net_pnl_usd == null) continue;
    if (t.net_pnl_usd >= 0) b.wins += 1; else b.losses += 1;
  }
  const activity = days.map((k) => ({ key: k, ...perDay.get(k)! }));
  const actWins = activity.reduce((a, d) => a + d.wins, 0);
  const actLosses = activity.reduce((a, d) => a + d.losses, 0);

  // Week schedule (Mon..Sun, IST).
  const today = istWeekday(now);
  const day = pickedDay ?? today;
  const weekStart = now - today * DAY;
  const week = Array.from({ length: 7 }, (_, i) => {
    const t = weekStart + i * DAY;
    const running = strategies.filter((a) => a.is_active && (a.active_days ?? [0, 1, 2, 3, 4, 5, 6]).includes(i));
    return { i, t, running };
  });
  const daySlots = week[day].running.slice().sort((a, b) => a.entry_time_ist.localeCompare(b.entry_time_ist));

  // Where P&L comes from (by contract kind) and the strongest strategies.
  const kindCount = new Map<string, number>();
  for (const t of stats.recent_trades) kindCount.set(contractKind(t.symbol), (kindCount.get(contractKind(t.symbol)) ?? 0) + 1);
  const palette = ["var(--accent)", "var(--accent-2)", "var(--accent-3)", "var(--gain)", "color-mix(in srgb, var(--text) 30%, transparent)"];
  const slices = [...kindCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, value], i) => ({ label, value, color: palette[i] }));
  const byAlgo = new Map<string, { net: number; count: number; wins: number }>();
  for (const c of cycles) {
    if (c.status === "open") continue;
    const g = byAlgo.get(c.algo_name) ?? { net: 0, count: 0, wins: 0 };
    g.net += c.net_pnl_usd ?? 0;
    g.count += 1;
    if ((c.net_pnl_usd ?? 0) > 0) g.wins += 1;
    byAlgo.set(c.algo_name, g);
  }
  const top = [...byAlgo.entries()].sort((a, b) => b[1].net - a[1].net).slice(0, 4);
  const topMax = Math.max(1, ...top.map(([, g]) => Math.abs(g.net)));

  const checklist = [
    { done: d.delta_active, label: "Connect Delta Exchange", meta: d.delta_active ? `Key ${p.delta_key_hint ?? "active"}` : "Wallet, positions and fills", to: "/profile?section=delta" },
    { done: p.balance_protection_enabled, label: "Arm portfolio protection", meta: "Daily loss floor & trailing lock", to: "/risk" },
    { done: algos.active_algos > 0, label: "Run a strategy", meta: `${algos.active_algos} of ${algos.total_algos} algos running`, to: "/algo-trade?asset=btc" },
    { done: d.backtests_count > 0, label: "Save a backtest", meta: `${d.backtests_count} saved runs`, to: "/backtesting" },
    { done: Boolean(p.nvidia_nim_configured), label: "Set up the AI advisor", meta: "NVIDIA NIM key", to: "/profile" },
  ];
  const doneCount = checklist.filter((c) => c.done).length;

  return (
    <div className="g-page">
      <PageHero
        kicker={<>{todayLine()} · Here’s what’s happening across your desk today</>}
        title={<>Welcome back, {p.name || "trader"}!</>}
        actions={
          <>
            {!d.delta_active && (
              <Link className="button g-btn-glass" to="/profile?section=delta">
                <Icon name="key" width="15" height="15" /> {p.delta_configured ? "Review connection" : "Connect exchange"}
              </Link>
            )}
            <Link className="button g-btn-glass" to="/algo-trade?asset=btc">
              <Icon name="plus" width="15" height="15" /> New algo
            </Link>
            <Link className="button g-btn-glass" to="/backtesting">
              <Icon name="sliders" width="15" height="15" /> Run backtest
            </Link>
            <button type="button" className="g-round" disabled={summary.isFetching} onClick={() => void summary.refetch()}
              aria-label={summary.isFetching ? "Syncing" : "Sync dashboard"} title="Sync dashboard">
              <Icon name="refresh" width="16" height="16" />
            </button>
          </>
        }
        strip={[
          { ring: algos.total_algos ? algos.active_algos / algos.total_algos : 0, value: <>{algos.active_algos}<small>/{algos.total_algos}</small></>, label: "Algos running" },
          { icon: "activity", value: d.delta_active ? snap.open_positions_count : "—", label: "Open positions" },
          { icon: "shield", value: p.balance_protection_enabled ? "Armed" : "Off", label: "Protection" },
        ]}
        aside={
          <HeroCard
            live={d.delta_active}
            label={<>Delta wallet</>}
            tag="USD"
            value={<Money value={snap.total_balance_usd} masked={mask} />}
            delta={
              <Delta value={d.delta_active ? snap.unrealized_pnl_usd : null} suffix="unrealized">
                {fmtUsd(d.delta_active ? snap.unrealized_pnl_usd : null, true, mask)}
              </Delta>
            }
            foot={<>Avail {fmtUsd(snap.available_balance_usd, false, mask)} · Margin {fmtUsd(snap.blocked_margin_usd, false, mask)} · Synced {synced}</>}
          />
        }
      />

      {p.delta_configured && d.delta_error && <Notice kind="error">Delta Exchange sync warning: {d.delta_error}</Notice>}

      <Bento cols="minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)" className="g-dash-top">
        <Panel
          className="g-rows-2"
          id="pnl-overview"
          title="P&L overview"
          subtitle={`Last ${series.length} closed trades · ${basis === "net" ? "after fees" : "before fees"}`}
          action={<Segmented label="P&L basis" value={basis} onChange={setBasis} options={[{ value: "net", label: "Net" }, { value: "gross", label: "Gross" }]} />}
        >
          <div className="g-figure-line">
            <span className="g-figure g-count"><Money value={basis === "net" ? stats.net_pnl_usd : stats.gross_pnl_usd} signed masked={mask} /></span>
            <Delta value={winRate == null ? null : winRate - 50} suffix="win rate">{winRate == null ? "—" : `${winRate}%`}</Delta>
          </div>
          {mask ? (
            <Empty icon="eyeOff" title="Balances are hidden" detail="Turn off masking in the top bar to see the P&L chart." />
          ) : series.length ? (
            <ThinBars
              data={series}
              format={(v) => fmtUsd(v, true)}
              height={230}
              axisLabels={[series[0].label, series[Math.floor(series.length / 2)].label, series[series.length - 1].label]}
            />
          ) : (
            <Empty icon="activity" title="No closed trades yet" detail="Once trades sync from Delta Exchange, each one appears here as a bar." />
          )}
        </Panel>

        <KpiCard
          title="Closed trades"
          icon="history"
          viz={<Sparkline data={cumulative.length > 1 ? cumulative : [0, 0]} label="Cumulative P&L" />}
          value={stats.sampled_trades.toLocaleString()}
          foot={`${stats.total_saved_trades} saved · ${d.backtests_count} backtests`}
        />
        <KpiCard
          title="Last 7 trades"
          icon="activity"
          viz={<MiniBars data={last7.length ? last7.map((s) => s.value) : [0]} labels={last7.map((_, i) => `${i - last7.length + 1 || "now"}`)} />}
          value={mask ? "••••" : fmtUsd(last7.reduce((a, s) => a + s.value, 0), true)}
          tone={last7.reduce((a, s) => a + s.value, 0) > 0 ? "gain" : last7.reduce((a, s) => a + s.value, 0) < 0 ? "loss" : "neutral"}
          foot={`${last7.filter((s) => s.value > 0).length} green · ${last7.filter((s) => s.value < 0).length} red`}
        />
        <KpiCard
          title="Win rate"
          icon="check"
          viz={
            <div className="g-kpi-split">
              <ul className="g-legend">
                <li><i className="is-gain" />Won <b>{stats.wins}</b></li>
                <li><i />Lost <b>{stats.losses}</b></li>
              </ul>
              <Gauge value={winRate == null ? null : winRate / 100} label={`Win rate ${winRate ?? "unknown"}%`} />
            </div>
          }
          value={winRate == null ? "—" : <>{Math.floor(winRate)}<span className="g-cents">{(winRate % 1).toFixed(1).slice(1)}%</span></>}
          foot={closed ? `${closed} closed trades` : "No closed trades yet"}
        />
        <KpiCard
          title="Fees paid"
          icon="database"
          viz={<SegBar value={feeShare} label="Fees as a share of gross P&L" />}
          value={<Money value={stats.fees_usd} masked={mask} />}
          foot={stats.gross_pnl_usd ? `${Math.round(feeShare * 100)}% of gross P&L` : "Exchange & settlement fees"}
        />
      </Bento>

      <Bento cols="minmax(0, 1.25fr) minmax(0, 1fr)">
        <Panel id="recent-trades" title="Recent trades" subtitle="Synced from Delta Exchange" action={<ViewAll to="/portfolio/history" />}>
          {stats.recent_trades.length ? (
            <Rows label="Recent trades">
              {stats.recent_trades.slice(0, 6).map((t, i) => (
                <Row
                  key={`${t.symbol}-${i}`}
                  lead={<Avatar name={/put/i.test(t.contract_type) || t.symbol.startsWith("P-") ? "P" : /call/i.test(t.contract_type) || t.symbol.startsWith("C-") ? "C" : t.symbol} />}
                  title={t.symbol}
                  meta={`${t.trade_date_ist ?? "—"} · ${t.size} lots @ ${fmtUsd(t.fill_price, false, false)}`}
                >
                  <Pill tone={t.side === "sell" ? "warn" : "info"}>{t.side === "sell" ? "Sell" : "Buy"}</Pill>
                  <b className={t.net_pnl_usd == null ? undefined : t.net_pnl_usd >= 0 ? "is-gain" : "is-loss"}>{fmtUsd(t.net_pnl_usd, true, mask)}</b>
                </Row>
              ))}
            </Rows>
          ) : (
            <Empty icon="history" title="No trades saved yet" detail="Connect Delta Exchange and your fills and P&L sync here automatically." />
          )}
        </Panel>

        <Panel id="cycle-outcomes" title="Algo outcomes" subtitle={`${cycles.length} cycles across ${strategies.length} strategies`} action={<ViewAll to="/algo-trade?asset=btc">Algo desk</ViewAll>}>
          <div className="g-figure-line">
            <span className="g-figure g-count"><Money value={algoData.data?.performance.total_net_pnl_usd ?? 0} signed masked={mask} /></span>
            <span className="g-muted">Net P&amp;L from algos</span>
          </div>
          {stages.length ? (
            <div className="g-stages">
              {stages.map(([label, g]) => (
                <div key={label} className={`g-stage is-${toneOf(g.net)}`}>
                  <span className="g-stage-fill" style={{ height: `${18 + (g.count / stageMax) * 82}%` }} />
                  <strong>{label}</strong>
                  <small>{mask ? "••••" : fmtUsd(g.net, true)} · {g.count}</small>
                </div>
              ))}
            </div>
          ) : (
            <Empty icon="zap" title="No algo cycles yet" detail="Each entry and exit your strategies make is grouped here by how it closed." />
          )}
        </Panel>
      </Bento>

      <Bento cols="minmax(0, 1.25fr) minmax(0, 1fr)">
        <Panel id="trading-activity" title="Trading activity" subtitle="Closed trades · last 14 days" action={<span className="g-muted">{istDate(now - 13 * DAY).slice(5)} – {istDate(now).slice(5)}</span>}>
          <div className="g-mini-tiles">
            <div><span><i style={{ background: "var(--text-secondary)" }} />Trades</span><b className="g-count">{actWins + actLosses}</b></div>
            <div><span><i style={{ background: "var(--accent)" }} />Wins</span><b className="g-count">{actWins}</b></div>
            <div><span><i style={{ background: "var(--accent-2)" }} />Losses</span><b className="g-count">{actLosses}</b></div>
          </div>
          <StackedBars
            data={activity.map((d, i) => ({
              label: d.key.slice(8),
              sub: new Date(`${d.key}T12:00:00`).toLocaleDateString("en-GB", { weekday: "narrow" }),
              parts: [d.wins, d.losses],
              highlight: i === activity.length - 1,
            }))}
            colors={["var(--accent)", "var(--accent-2)"]}
            describe={(pt) => `${pt.label}: ${pt.parts[0]} wins, ${pt.parts[1]} losses`}
          />
        </Panel>

        <Panel id="algo-schedule" title="Schedule" subtitle={`Week of ${new Date(weekStart).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`} action={<span className="g-muted">{strategies.filter((a) => a.is_active).length} running</span>}>
          <div className="g-week" role="group" aria-label="Pick a day">
            {week.map((w) => (
              <button key={w.i} type="button" aria-pressed={w.i === day} className={w.i === today ? "is-today" : undefined} onClick={() => setPickedDay(w.i)}>
                <small>{new Date(w.t).toLocaleDateString("en-GB", { weekday: "short", timeZone: "Asia/Kolkata" })}</small>
                <b>{new Date(w.t).toLocaleDateString("en-GB", { day: "numeric", timeZone: "Asia/Kolkata" })}</b>
                <span className="g-week-dots" aria-label={`${w.running.length} algos`}>{w.running.slice(0, 4).map((a) => <i key={a.id} />)}</span>
              </button>
            ))}
          </div>
          {daySlots.length ? (
            <Rows label="Algos scheduled for the selected day">
              {daySlots.map((a, i) => (
                <Row
                  key={a.id}
                  to={`/algo-trade?asset=${a.symbol === "XAUT" ? "gold" : "btc"}`}
                  lead={<span className="g-time"><b>{a.entry_time_ist}</b><small>{a.exit_time_ist}{a.exit_next_day ? " +1" : ""}</small></span>}
                  title={a.name}
                  meta={`${a.symbol === "XAUT" ? "Gold" : "BTC"} · ${a.lots_per_leg} lots per leg · ${a.expiry_mode.replace("_", " ")} expiry`}
                >
                  {i === 0 && day === today ? <span className="g-join">Open</span> : <Pill tone={a.execution_mode === "live" ? "loss" : "accent"}>{a.execution_mode === "live" ? "Live" : "Paper"}</Pill>}
                </Row>
              ))}
            </Rows>
          ) : (
            <Empty icon="calendar" title="Nothing scheduled" detail="No active strategy trades on this day." />
          )}
        </Panel>
      </Bento>

      <Bento cols="minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)">
        <Panel id="pnl-sources" title="Trade mix" subtitle="Recent trades by contract" action={<span className="g-muted">{stats.recent_trades.length} trades</span>}>
          {slices.length ? (
            <Donut slices={slices} total={stats.recent_trades.length} caption="Trades" />
          ) : (
            <Empty icon="pie" title="No trades to break down" />
          )}
        </Panel>

        <Panel id="top-strategies" title="Top strategies" subtitle="By net P&L of closed cycles" action={<ViewAll to="/algo-trade?asset=btc">Reports</ViewAll>}>
          {top.length ? (
            <ol className="g-rank">
              {top.map(([name, g], i) => (
                <li key={name}>
                  <span className={`g-rank-no ${i === 0 ? "is-first" : ""}`}>{i + 1}</span>
                  <Avatar name={name} />
                  <div className="g-rank-main">
                    <div><strong>{name}</strong><b className={g.net >= 0 ? "is-gain" : "is-loss"}>{mask ? "••••" : fmtUsd(g.net, true)}</b></div>
                    <Progress value={Math.abs(g.net) / topMax} tone={g.net >= 0 ? "accent" : "loss"} />
                    <small>{g.count} cycles · {g.count ? Math.round((g.wins / g.count) * 100) : 0}% wins</small>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <Empty icon="trophy" title="No closed cycles yet" detail="Strategies rank here once they complete a cycle." />
          )}
        </Panel>

        <Panel id="checklist" title="Today’s checklist" subtitle="Get the desk fully set up" action={<span className="g-check-count"><span className="g-ring" style={{ "--p": doneCount / checklist.length } as CSSProperties} aria-hidden="true" />{doneCount}/{checklist.length}</span>}>
          <Rows label="Setup checklist">
            {checklist.map((c) => (
              <Row key={c.label} to={c.to} strike={c.done}
                lead={<span className={c.done ? "g-check is-done" : "g-check"} aria-label={c.done ? "Done" : "To do"}>{c.done && <Icon name="check" width="13" height="13" />}</span>}
                title={c.label} meta={c.meta}>
                {!c.done && <Icon name="arrowRight" width="14" height="14" />}
              </Row>
            ))}
          </Rows>
        </Panel>
      </Bento>

      <Bento cols="minmax(0, 1.4fr) minmax(0, 1fr)">
        <Panel id="open-positions" title="Open positions" subtitle="Sorted by time to expiry" action={<ViewAll to="/portfolio/active">Positions</ViewAll>}>
          {d.active_positions.length ? (
            <Rows label="Open positions">
              {d.active_positions.slice().sort((a, b) => (a.minutes_to_expiry ?? 1e9) - (b.minutes_to_expiry ?? 1e9)).slice(0, 6).map((pos) => {
                const left = pos.minutes_to_expiry;
                const tone: Tone = left != null && left < 60 ? "warn" : "accent";
                return (
                  <Row key={pos.product_id}
                    lead={<Avatar name={pos.symbol.startsWith("P-") ? "P" : pos.symbol.startsWith("C-") ? "C" : pos.symbol} />}
                    title={pos.symbol}
                    meta={`${pos.side === "short" ? "Short" : "Long"} ${pos.abs_size} · entry ${fmtUsd(pos.entry_price)} · mark ${fmtUsd(pos.mark_price)}`}>
                    <span className="g-expiry">
                      <small>{pos.expiry_remaining ?? (left != null ? `${Math.floor(left / 60)}h ${left % 60}m` : pos.expiry_date ?? "—")}</small>
                      <Progress value={left == null ? 0 : 1 - Math.min(1, left / 1440)} tone={tone} />
                    </span>
                    <b className={pos.unrealized_pnl_usd >= 0 ? "is-gain" : "is-loss"}>{fmtUsd(pos.unrealized_pnl_usd, true, mask)}</b>
                  </Row>
                );
              })}
            </Rows>
          ) : (
            <Empty icon="activity" title="No open positions" detail={d.delta_active ? "Positions opened on Delta Exchange appear here with time to expiry." : "Connect Delta Exchange to see live positions."} />
          )}
        </Panel>

        <Panel id="activity-feed" title="Activity feed" subtitle="Latest algo events" action={algos.active_algos > 0 ? <Pill tone="gain">Live</Pill> : <Pill>Idle</Pill>}>
          {logs.length ? (
            <ol className="g-feed">
              {logs.slice(0, 7).map((l) => (
                <li key={l.id}>
                  <span className="g-chip-icon"><Icon name={logIcon(l.event_type)} width="14" height="14" /></span>
                  <div>
                    <p><strong>{algoName.get(l.algo_id) ?? `Algo #${l.algo_id}`}</strong> {human(l.event_type).toLowerCase()}</p>
                    <small>{[l.details, l.combined_pnl_usd != null ? `P&L ${fmtUsd(l.combined_pnl_usd, true, mask)}` : null, ago(l.created_at)].filter(Boolean).join(" · ")}</small>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <Empty icon="radio" title="No algo activity yet" detail="Entries, exits and skips from your strategies stream in here." />
          )}
        </Panel>
      </Bento>

      <Bento cols="minmax(0, 1fr) minmax(0, 1fr)">
        <Panel
          id="market-monitor"
          title={market === "btc" ? "BTC sideways monitor" : "Gold monitor"}
          subtitle={market === "btc" ? "Is BTC ranging enough to sell both ATM legs?" : "Live Gold options chain"}
          action={<Segmented label="Market" value={market} onChange={setMarket} options={[{ value: "btc", label: "BTC" }, { value: "gold", label: "Gold" }]} />}
        >
          {market === "btc" ? (
            <>
              <div className="g-figure-line">
                <span className="g-figure g-count"><Money value={sideways.btc_spot_usd} /></span>
                {sideways.btc_spot_usd == null || !sideways.samples
                  ? <Pill>No data</Pill>
                  : <Pill tone={sideways.is_sideways ? "gain" : "warn"}>{sideways.is_sideways ? "Sideways" : "Trending"}</Pill>}
              </div>
              <dl className="g-facts">
                <div><dt>Recent move</dt><dd>{sideways.recent_move_pct}%</dd></div>
                <div><dt>ATM strike</dt><dd>{sideways.atm_strike != null ? fmtUsd(sideways.atm_strike) : "—"}</dd></div>
                <div><dt>ATM straddle</dt><dd>{fmtUsd(sideways.atm_straddle_mark_usd)}</dd></div>
                <div><dt>Samples</dt><dd>{sideways.samples}</dd></div>
              </dl>
              <div className="g-links"><Link to="/backtesting">BTC backtest <Icon name="arrowRight" width="13" height="13" /></Link><Link to="/algo-trade?asset=btc">BTC algos <Icon name="arrowRight" width="13" height="13" /></Link></div>
            </>
          ) : (
            <>
              <div className="g-figure-line">
                <span className="g-figure g-count"><Money value={goldChain.data?.spot_usd ?? snap.xaut_spot_usd} /></span>
                <Pill tone="accent">{goldChain.data ? `${goldChain.data.contract_count} contracts` : "Gold"}</Pill>
              </div>
              <dl className="g-facts">
                <div><dt>ATM straddle</dt><dd>{goldChain.data?.atm ? fmtUsd(goldChain.data.atm.combined_mark_usd) : "—"}</dd></div>
                <div><dt>ATM strike</dt><dd>{goldChain.data?.atm ? fmtUsd(goldChain.data.atm.strike) : "—"}</dd></div>
                <div><dt>Expiries</dt><dd>{goldChain.data?.expiries.length ?? "—"}</dd></div>
                <div><dt>Settlement</dt><dd>{goldChain.data?.settlement_ist ?? "—"}</dd></div>
              </dl>
              <div className="g-links"><Link to="/backtesting?asset=gold-options">Gold backtest <Icon name="arrowRight" width="13" height="13" /></Link><Link to="/algo-trade?asset=gold">Gold algos <Icon name="arrowRight" width="13" height="13" /></Link></div>
            </>
          )}
        </Panel>


        <Panel id="protection" title="Portfolio protection" subtitle="Daily loss floor & trailing lock" action={<Pill tone={p.balance_protection_enabled ? "gain" : "neutral"}>{p.balance_protection_enabled ? "Armed" : "Disabled"}</Pill>}>
          <dl className="g-facts">
            <div><dt>Peak P&amp;L</dt><dd className={(p.balance_protection_peak_pnl_usd ?? 0) > 0 ? "is-gain" : (p.balance_protection_peak_pnl_usd ?? 0) < 0 ? "is-loss" : undefined}>{p.balance_protection_peak_pnl_usd != null ? fmtUsd(p.balance_protection_peak_pnl_usd, true, mask) : "—"}</dd></div>
            <div><dt>Locked floor</dt><dd>
              {p.balance_protection_locked_floor_usd != null
                ? fmtUsd(p.balance_protection_locked_floor_usd, true, mask)
                : p.balance_protection_enabled
                  ? p.balance_protection_max_loss_unit === "percent"
                    ? `-${p.balance_protection_max_loss_usd || "10"}% day`
                    : `-$${p.balance_protection_max_loss_usd || "50"}`
                  : "—"}
            </dd></div>
            <div><dt>Current P&amp;L</dt><dd className={(snap.unrealized_pnl_usd ?? 0) > 0 ? "is-gain" : (snap.unrealized_pnl_usd ?? 0) < 0 ? "is-loss" : undefined}>{fmtUsd(d.delta_active ? snap.unrealized_pnl_usd : null, true, mask)}</dd></div>
            <div><dt>Trailing</dt><dd>
              {p.balance_protection_trailing_enabled
                ? `+$${p.balance_protection_trail_activation_usd || "15"} (lock +$${p.balance_protection_breakeven_profit_usd || "2"})`
                : "Hard loss only"}
            </dd></div>
          </dl>
          <div className="g-links"><Link to="/risk">Open risk center <Icon name="arrowRight" width="13" height="13" /></Link></div>
        </Panel>
      </Bento>

      {market === "gold" && goldChain.data && (
        <OptionChainScene key={goldChain.data.active_expiry} asset="Gold" feed={goldChain.data} />
      )}

      <Panel
        id="ai-advisor"
        title={<><Icon name="sparkles" width="17" height="17" /> AI trade advisor</>}
        subtitle="Reviews your saved trades, mistakes, open positions and strategy confidence. Advisory only: it never places orders."
        action={!p.nvidia_nim_configured && onOpenAiSettings ? (
          <button type="button" className="secondary" onClick={onOpenAiSettings}><Icon name="key" width="14" height="14" /> Configure NIM key</button>
        ) : undefined}
      >
        <form className="g-ask" onSubmit={(e) => { e.preventDefault(); aiMut.mutate(question); }}>
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            aria-label="Question for the trade advisor"
            placeholder="Ask about your straddles, sideways timing, or recent mistakes…"
          />
          <button type="submit" disabled={aiMut.isPending}>
            <Icon name="sparkles" width="15" height="15" /> {aiMut.isPending ? "Analyzing…" : "Run audit"}
          </button>
          {insights && <button type="button" className="secondary" onClick={() => setAiModalOpen(true)}>Last report</button>}
        </form>
        {aiMut.isError && <Notice kind="error">{requestError(aiMut.error, "Could not generate AI insights.")}</Notice>}
      </Panel>

      {aiModalOpen && insights && (
        <ModalBackdrop>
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
        </ModalBackdrop>
      )}

    </div>
  );
}
