import { DateField } from "../components/ui/Calendar";
import { CustomTimePicker } from "../components/ui/TimePicker";
import { BacktestProgress } from "../components/backtesting/BacktestProgress";
import { lazy, type ComponentProps } from "react";
import { APP_MODE, IS_BACKTEST_MODE } from "../appMode";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/axios";
import { PageHero, Panel, Pill, Money } from "../design/Glass";
import { Notice, requestError } from "../components/ui/Workspace";
import { CustomSelect } from "../components/ui/CustomSelect";
import { useConfirmDialog } from "../components/ui/ConfirmDialog";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { formatBacktestDuration } from "../utils/date";
import "../design/pages/mt5.css";
import "../design/pages/algo.css";
import "../design/pages/delta-neutral.css";


const StrategyIdeas = import.meta.env.VITE_APP_MODE === "algo"
  ? (_props: ComponentProps<typeof import("../components/backtesting/StrategyIdeas").StrategyIdeas>) => null
  : lazy(() => import("../components/backtesting/StrategyIdeas").then(m => ({default: m.StrategyIdeas})));

type Strategy = { id: number; name: string; symbol: string; is_active: boolean; entry_time_ist: string; lots_per_leg: number; last_message: string | null; execution_mode: string; combined_stop_loss_usd: number; combined_sl_unit: string; combined_take_profit_usd: number; combined_tp_unit: string };
type TradeGreeks = { delta?: number | null; gamma?: number | null; theta?: number | null; vega?: number | null };
type Trade = { symbol: string; opened_at?: string; closed_at?: string; entry: number; exit: number; gross?: number; fees?: number; net: number; reason: string; method: string; entry_greeks?: TradeGreeks };
type EnrichedTrade = Trade & { cumBooked?: number; reentry?: Trade | null };
type Session = { expiry?: string; initial_credit_usd?: number; gross?: number; fees?: number; net?: number; status?: string; events: Trade[] };
type Cycle = { id: number; algo_id:number; mode:string; algo_name: string; call_symbol: string; put_symbol: string; status: string; net_pnl_usd: number; orders: Trade[]; exit_thresholds?: { pending?: {symbol:string; client_order_id:string; filled_lots?:number; order_id?:number}[] } };
type HistoricalJob = { job_id: string; status: "running" | "completed" | "failed" | "cancelled"; processed: number; total: number; unit?:string; date: string | null; result?: Replay; error?: string };
type Replay = { closed_sessions: number; incomplete_sessions: number; net_pnl_usd: number; rolls: number; source?: string; missing_dates?: string[]; sessions: Session[] };

const EARLIEST_AVAILABLE_DATE: Record<string, string> = {
  BTC: "2023-12-29",
  XAUT: "2026-07-23",
};

function todayIstIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const istFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatIst(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : istFmt.format(d);
}

function formatPrem(value?: number): string {
  return typeof value === "number" && Number.isFinite(value) ? `$${value.toFixed(2)}` : "—";
}

function reasonTone(reason: string): "gain" | "loss" | "accent" | "neutral" {
  if (reason === "target") return "gain";
  if (reason === "stop_loss") return "loss";
  if (reason === "premium_3x") return "accent";
  return "neutral";
}

function formatGreeks(g?: TradeGreeks): string {
  if (!g) return "—";
  const parts: string[] = [];
  if (typeof g.delta === "number") parts.push(`Δ ${g.delta.toFixed(2)}`);
  if (typeof g.gamma === "number") parts.push(`Γ ${g.gamma.toFixed(4)}`);
  if (typeof g.theta === "number") parts.push(`Θ ${g.theta.toFixed(2)}`);
  if (typeof g.vega === "number") parts.push(`ν ${g.vega.toFixed(2)}`);
  return parts.length ? parts.join(" · ") : "—";
}

function trades(rows: EnrichedTrade[], hidden: boolean) {
  return (
    <table className="dn-table">
      <thead>
        <tr>
          <th scope="col">Contract</th>
          <th scope="col">Entry (IST)</th>
          <th scope="col" className="num">Entry prem</th>
          <th scope="col">Close (IST)</th>
          <th scope="col" className="num">Close prem</th>
          <th scope="col">Re-enter (roll)</th>
          <th scope="col">Greeks (Δ · Γ · Θ · ν)</th>
          <th scope="col" className="num">Booked prem</th>
          <th scope="col" className="num">Cum. booked</th>
          <th scope="col" className="num">Fees</th>
          <th scope="col" className="num">Net P&amp;L</th>
          <th scope="col">Reason</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            <td className="dn-contract">{row.symbol}</td>
            <td>{formatIst(row.opened_at)}</td>
            <td className="num">{formatPrem(row.entry)}</td>
            <td>{formatIst(row.closed_at)}</td>
            <td className="num">{formatPrem(row.exit)}</td>
            <td className="dn-roll-cell">
              {row.reentry
                ? <><strong>{row.reentry.symbol}</strong> @ {formatPrem(row.reentry.entry)} · {formatIst(row.reentry.opened_at)}</>
                : "—"}
            </td>
            <td className="dn-roll-cell">{formatGreeks(row.entry_greeks)}</td>
            <td className="num">{typeof row.gross === "number" ? <Money value={row.gross} masked={hidden} /> : "—"}</td>
            <td className="num">{typeof row.cumBooked === "number" ? <Money value={row.cumBooked} masked={hidden} /> : "—"}</td>
            <td className="num">{typeof row.fees === "number" ? formatPrem(row.fees) : "—"}</td>
            <td className="num"><Money value={row.net} masked={hidden} /></td>
            <td><Pill tone={reasonTone(row.reason)} dot={false}>{row.reason.replaceAll("_", " ")}</Pill></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function enrichSessionEvents(events: Trade[]): EnrichedTrade[] {
  let running = 0;
  return events.map((row, idx) => {
    const hasGross = typeof row.gross === "number" && Number.isFinite(row.gross);
    if (hasGross) running += row.gross as number;
    let reentry: Trade | null = null;
    if (row.reason === "premium_3x" && row.closed_at) {
      const side = row.symbol.slice(0, 2);
      reentry = events.find((candidate, j) =>
        j !== idx && candidate.symbol.startsWith(side) && candidate.opened_at === row.closed_at
      ) ?? null;
    }
    return { ...row, cumBooked: hasGross ? running : undefined, reentry };
  });
}

function computeReplayMetrics(sessions: Session[], netPnlUsd: number, initialCapital: number) {
  const start = Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : 100;
  let equity = start;
  let peak = start;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  for (const session of sessions) {
    const sNet = typeof session.net === "number"
      ? session.net
      : (session.events ?? []).reduce((sum, e) => sum + e.net, 0);
    equity += sNet;
    if (equity > peak) peak = equity;
    const ddUsd = peak - equity;
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
  }
  const returnPct = (netPnlUsd / start) * 100;
  return { start, returnPct, maxDdUsd, maxDdPct, finalEquity: start + netPnlUsd };
}

export default function DeltaNeutralPage() {
  const [asset, setAsset] = useState("BTC");
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [mode, setMode] = useState("paper");
  const [liveEnabled, setLiveEnabled] = useState(false);
  const confirm = useConfirmDialog();
  const [tab, setTab] = useState<"paper" | "history">(IS_BACKTEST_MODE ? "history" : "paper");
  const [error, setError] = useState("");
  const [loss, setLoss] = useState("50");
  const [target, setTarget] = useState("50");
  const [stopUnit, setStopUnit] = useState("percent");
  const [expiryMode, setExpiryMode] = useState<"daily" | "next_day" | "weekly" | "next_weekly">("next_weekly");
  const [targetDelta, setTargetDelta] = useState("0.25");
  const [maxDeltaDiff, setMaxDeltaDiff] = useState("0.03");
  const [rollRatio, setRollRatio] = useState("3");
  const [initialCapital, setInitialCapital] = useState("1000");
  const [lots, setLots] = useState("100");
  const [startDate, setStartDate] = useState(EARLIEST_AVAILABLE_DATE.BTC);
  const [endDate, setEndDate] = useState(todayIstIso);
  const [entry,setEntry] = useState("09:30");
  const durationLabel = formatBacktestDuration(startDate, endDate);
  const [job, setJob] = useState<HistoricalJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [historySource, setHistorySource] = useState("exchange");
  const [result, setResult] = useState<Replay | null>(null);
  const [hidden] = useBalanceVisibility();
  async function refresh() {
    const { data } = await api.get("/delta-neutral");
    setStrategies(data.strategies);
    setLiveEnabled(data.live_enabled);
    setCycles(data.cycles);
  }
  useEffect(() => {
    if (tab !== "paper") return;
    let mounted = true;
    function poll() { void refresh().catch(e => { if (mounted) setError(requestError(e, "Unable to load strategies.")); }); }
    poll();
    const timer = setInterval(poll, 5000);
    return () => { mounted = false; clearInterval(timer); };
  }, [tab]);
  useEffect(() => {
    if (!job || job.status !== "running") return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const {data} = await api.get<HistoricalJob>(`/delta-neutral/historical/${job.job_id}`);
        if (cancelled) return;
        setJob(data);
        if (data.status === "completed" && data.result) setResult(data.result);
        if (data.status === "failed") setError(data.error ?? "Historical replay failed.");
      } catch (e) {
        if (!cancelled) { setError(requestError(e, "Unable to check replay progress.")); setJob(null); }
      }
    }, 1500);
    return () => { cancelled = true; clearInterval(timer); };
  }, [job?.job_id, job?.status]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const common = {
      symbol: asset,
      lots_per_leg: Number(data.get("lots")),
      combined_stop_loss_usd: Number(data.get("loss")),
      combined_sl_unit: stopUnit,
      combined_take_profit_usd: Number(data.get("target")),
      combined_tp_unit: "percent",
    };
    const backtestOpts = {
      expiry_mode: expiryMode,
      target_delta: Number(targetDelta) || 0.25,
      max_delta_diff: Number(maxDeltaDiff) || 0.03,
      roll_ratio: Number(rollRatio) || 3,
    };
    setBusy(true); setError(""); setResult(null); setJob(null);
    try {
      if (tab === "paper") {
        await api.post("/delta-neutral", { ...common, name: data.get("name"), entry_time_ist: data.get("entry"), execution_mode: mode, confirmation: data.get("confirmation") ?? "" });
        await refresh();
      } else if (historySource === "exchange") {
        const {data: response} = await api.post("/delta-neutral/historical", { ...common, ...backtestOpts, start_date:data.get("start"), end_date:data.get("end"), entry_time_ist:data.get("entry") }, {headers:{Prefer:"respond-async"}});
        if (response.job_id) setJob(response);
        else setResult(response);
      } else {
        const file = data.get("file");
        if (!(file instanceof File) || !file.size) throw new Error("Choose a chronological JSON snapshot file.");
        const {data: response} = await api.post("/delta-neutral/backtest", { ...common, ...backtestOpts, snapshots: JSON.parse(await file.text()) }, {headers:{Prefer:"respond-async"}});
        if (response.job_id) setJob(response);
        else setResult(response);
      }
    } catch (e) { setError(requestError(e, e instanceof Error ? e.message : "Request failed.")); }
    finally { setBusy(false); }
  }
  async function toggle(item: Strategy) {
    if (!item.is_active && item.execution_mode === "live") {
      confirm.ask({ title:"Activate live Delta Neutral", tone:"danger", description:"This strategy can submit real short-option orders and repeated adjustments using your Delta Exchange account.", requireText:"ACTIVATE LIVE", confirmLabel:"Activate live", onConfirm:async()=>{await api.post(`/delta-neutral/${item.id}/active?active=true&confirmation=ACTIVATE%20LIVE`); await refresh();} });
      return;
    }
    confirm.ask({
      title: item.is_active ? "Pause Delta Neutral strategy?" : "Activate paper strategy?",
      description: item.name + " · " + item.symbol + " · " + item.execution_mode,
      tone: "warning", confirmLabel: item.is_active ? "Pause" : "Activate paper",
      onConfirm: async () => {
        await api.post("/delta-neutral/" + item.id + "/active?active=" + !item.is_active);
        await refresh();
      },
    });
  }
  return <div className="g-page algo-page mt5-workspace">
    <PageHero title="Delta Neutral" subtitle="Same-day BTC and Gold short options with 0.25 delta entry and single-leg premium rebalancing" actions={<>{APP_MODE === "full" && <div className="mode-tabs" role="tablist"><button role="tab" aria-selected={tab==="paper"} onClick={()=>setTab("paper")}>Algo trading</button><button role="tab" aria-selected={tab==="history"} onClick={()=>setTab("history")}>Historical replay</button></div>}
      {tab === "history" ? <StrategyIdeas key={asset} market={asset + " Delta Neutral"} context={{
        historySource, sessions: result?.closed_sessions, incomplete: result?.incomplete_sessions,
        net_usd: result?.net_pnl_usd, rolls: result?.rolls,
      }} candidates={[[30, 50], [50, 50], [40, 60]].map(([stop, take]) => ({
        title: "Premium exits " + stop + "/" + take,
        values: "Stop " + stop + "% · Target " + take + "% of initial premium · 0.25Δ · 3× roll",
        apply: () => { setStopUnit("percent"); setLoss(String(stop)); setTarget(String(take)); setTargetDelta("0.25"); setRollRatio("3"); },
      }))} /> : <AiAdvisorControl key={asset} module="delta_neutral" getContext={() => ({ asset, tab, liveEnabled, strategies: strategies.filter(row => row.symbol === asset)
            .map(({execution_mode, is_active, entry_time_ist, lots_per_leg, combined_stop_loss_usd, combined_sl_unit}) =>
              ({execution_mode, is_active, entry_time_ist, lots_per_leg, combined_stop_loss_usd, combined_sl_unit})),
            cycles: cycles.filter(row => row.call_symbol.includes(asset)).map(({status, mode, net_pnl_usd}) => ({status, mode, net_pnl_usd})) })} />}
      </>}/>
    <Panel title="Strategy configuration" subtitle="Sell a call and put; adjust the profitable cheaper leg when the other premium reaches 3×.">
      {error && <Notice kind="error">{error}</Notice>}
      <form className="mt5-account-form dn-form" onSubmit={submit}>
        <div className="mt5-fields">
          <label>Asset<CustomSelect ariaLabel="Asset" value={asset} onChange={value => {
            setAsset(value);
            setLots(value === "XAUT" ? "1000" : "100");
            setStartDate(EARLIEST_AVAILABLE_DATE[value] ?? EARLIEST_AVAILABLE_DATE.BTC);
            setEndDate(todayIstIso());
            setResult(null);
          }} options={[{value:"BTC",label:"BTC options"},{value:"XAUT",label:"Gold options"}]}/></label>
          {tab==="history" && <><label>Expiry cycle<CustomSelect ariaLabel="Expiry cycle" value={expiryMode} onChange={v => setExpiryMode(v as "daily" | "next_day" | "weekly" | "next_weekly")} options={[{value:"daily",label:"Daily (same-day)"},{value:"next_day",label:"Next day"},{value:"weekly",label:"Weekly (this Friday)"},{value:"next_weekly",label:"Next week (next Friday)"}]}/></label>
          <label>Target delta (each side)<input type="number" name="target_delta" min="0.05" max="0.50" step="0.01" required value={targetDelta} onChange={e=>setTargetDelta(e.target.value)}/></label>
          <label>Max delta gap (±Δ)<input type="number" name="max_delta_diff" min="0.005" max="0.20" step="0.005" required value={maxDeltaDiff} onChange={e=>setMaxDeltaDiff(e.target.value)}/></label>
          <label>Roll ratio (× lower leg)<input type="number" name="roll_ratio" min="1.2" max="10" step="0.1" required value={rollRatio} onChange={e=>setRollRatio(e.target.value)}/></label></>}
          {tab==="paper" && <><label>Strategy name<input name="name" required maxLength={120} defaultValue="Same-day Delta Neutral"/></label><label>Execution mode<CustomSelect ariaLabel="Execution mode" value={mode} onChange={setMode} options={[{value:"paper",label:"Paper simulation"},...(liveEnabled?[{value:"live",label:"Live orders"}]:[])]}/></label>{mode==="live"&&<label>Type ENABLE DELTA NEUTRAL LIVE<input name="confirmation" required pattern="ENABLE DELTA NEUTRAL LIVE"/></label>}<label>Entry time (IST)<CustomTimePicker name="entry" ariaLabel="Entry time (IST)" value={entry} onChange={setEntry} required/></label></>}
          <label>Initial capital (USD)<input type="number" name="initial_capital" min="1" step="0.01" required value={initialCapital} onChange={e=>setInitialCapital(e.target.value)}/></label>
          <label>Lots per leg<input type="number" name="lots" min={1} max={10000} required value={lots} onChange={e=>setLots(e.target.value)}/></label>
          <label>Stop loss unit<CustomSelect ariaLabel="Stop loss unit" value={stopUnit} onChange={setStopUnit} options={[{value:"percent",label:"% of initial premium"},{value:"usd",label:"USD"}]}/></label>
          <label>Stop loss ({stopUnit==="percent"?"%":"USD"})<input type="number" name="loss" min=".01" step=".01" required value={loss} onChange={e=>setLoss(e.target.value)}/></label>
          <label>Target (% of initial premium)<input type="number" name="target" min="0" step=".01" required value={target} onChange={e=>setTarget(e.target.value)}/></label>
          {tab==="history" && <><label>Historical data<CustomSelect ariaLabel="Historical data" value={historySource} onChange={setHistorySource} options={[{value:"exchange",label:"Delta historical candles"},{value:"file",label:"Import quote snapshots"}]}/></label>{historySource==="exchange"?<><label>Start date<DateField name="start" ariaLabel="Start date" value={startDate} onChange={setStartDate} max={endDate || todayIstIso()} required/></label><label>End date<DateField name="end" ariaLabel="End date" value={endDate} onChange={setEndDate} min={startDate} max={todayIstIso()} required/></label><label>Entry time (IST)<CustomTimePicker name="entry" ariaLabel="Entry time (IST)" value={entry} onChange={setEntry} required/></label></>:<label>Historical snapshots (JSON)<input name="file" type="file" accept=".json,application/json" required/></label>}</>}
        </div>
        <div className="dn-form-footer">
          <Notice kind="info">Sells matched ~{targetDelta}Δ Call &amp; Put (max gap <strong>±{maxDeltaDiff}Δ</strong> — skips entry if no same-delta pair exists) on the <strong>{expiryMode === "next_weekly" ? "next-Friday weekly" : expiryMode === "weekly" ? "weekly (Friday)" : expiryMode === "next_day" ? "next-day" : "daily"}</strong> expiry{durationLabel ? <> · Duration: <strong>{durationLabel}</strong></> : null}. When one leg hits {rollRatio}× the cheaper profitable leg, buys back the cheaper leg and re-sells the same side at matching delta (±{maxDeltaDiff}Δ). Stop loss ({loss}{stopUnit === "percent" ? "%" : " USD"}) and take profit ({target}%) are measured against total initial CE + PE premium received (after fees).</Notice>
          <button type="submit" className="primary dn-run-btn" disabled={busy||job?.status==="running"}>{busy?"Working…":job?.status==="running"?"Replay running…":tab==="paper"?"Save paused strategy":"Run replay"}</button>
        </div>
      </form>
      {tab==="history" && <BacktestProgress busy={busy||job?.status==="running"} complete={job?.status==="completed"}
        progress={job ? {processed:job.processed,total:job.total,unit:job.unit ?? "sessions"} : null} label="Preparing historical replay…"/>}
      {tab==="history" && job?.status==="running" && <div className="mt5-account-detail"><button className="secondary" onClick={async()=>{try{setJob((await api.delete(`/delta-neutral/historical/${job.job_id}`)).data);}catch(e){setError(requestError(e,"Unable to cancel replay."));}}}>Cancel replay</button></div>}
    </Panel>
    {tab==="paper" && <><Panel title="Saved strategies">{strategies.length===0?<p>No strategies configured.</p>:strategies.map(item=><div key={item.id} className="mt5-connection-choice"><strong>{item.name}</strong><span>{item.symbol} · {item.entry_time_ist} IST · {item.lots_per_leg} lots · {item.execution_mode}</span><span>SL {item.combined_stop_loss_usd}{item.combined_sl_unit==="percent"?"%":" USD"} · Target {item.combined_tp_unit==="percent"&&item.combined_take_profit_usd>0?`${item.combined_take_profit_usd}%`:"Off"}</span><Pill tone={item.is_active?"gain":"neutral"}>{item.is_active?"Active":"Paused"}</Pill><span>{item.last_message}</span><button className="secondary" onClick={()=>void toggle(item)}>{item.is_active?"Pause":item.execution_mode==="live"?"Activate live":"Activate paper"}</button></div>)}</Panel>
    <Panel title="Trade cycles">{cycles.map(c=><div key={c.id} className="mt5-account-detail"><h3>{c.algo_name} · {c.status}</h3><p>{c.call_symbol} / {c.put_symbol} · <Money value={c.net_pnl_usd} masked={hidden}/></p>{c.exit_thresholds?.pending&&<Notice kind="error">Execution requires review. Check actual exchange positions and orders. {c.exit_thresholds.pending.map(order=><div key={order.client_order_id}>{order.symbol} · {order.client_order_id} · filled {order.filled_lots??"unknown"}</div>)}</Notice>}{(c.status==="open"&&c.mode==="live"&&c.exit_thresholds?.pending)&&<button className="secondary" onClick={()=>confirm.ask({title:"Confirm exchange is flat",tone:"warning",description:"Verify related orders and positions on the exchange. The unresolved cycle will be archived without treating unverified P&L as realized.",requireText:"VERIFIED FLAT",confirmLabel:"Verify and archive",onConfirm:async()=>{await api.post(`/delta-neutral/${c.algo_id}/acknowledge-flat?confirmation=VERIFIED%20FLAT`);await refresh();}})}>Acknowledge flat</button>}<div className="dn-session-body">{trades(c.orders, hidden)}</div></div>)}</Panel></>}
    {confirm.dialog}
    {tab==="history" && result && (() => {
      const cap = Number(initialCapital) || 1000;
      const metrics = computeReplayMetrics(result.sessions, result.net_pnl_usd, cap);
      const returnTone = metrics.returnPct >= 0 ? "gain" : "loss";
      return (
        <Panel
          title="Replay results"
          subtitle={`${durationLabel ? `Duration ${durationLabel} · ` : ""}${result.closed_sessions} closed · ${result.incomplete_sessions} incomplete · ${result.rolls} adjustments · Click any session row below to view entry, exit & re-enter times, premiums and Greeks.`}
        >
          <div className="dn-kpi-grid">
            <div className="dn-kpi">
              <span className="dn-kpi-label">Initial capital</span>
              <div className="dn-kpi-value">{formatPrem(metrics.start)}</div>
              <span className="dn-kpi-sub">Starting balance</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Net profit / P&amp;L</span>
              <div className={`dn-kpi-value ${result.net_pnl_usd >= 0 ? "is-gain" : "is-loss"}`}>
                <Money value={result.net_pnl_usd} masked={hidden} />
              </div>
              <span className="dn-kpi-sub">{result.closed_sessions} closed sessions</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Return %</span>
              <div className="dn-kpi-value">
                <Pill tone={returnTone}>{metrics.returnPct >= 0 ? "+" : ""}{metrics.returnPct.toFixed(2)}%</Pill>
              </div>
              <span className="dn-kpi-sub">vs initial capital</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Max drawdown</span>
              <div className={`dn-kpi-value ${metrics.maxDdUsd > 0 ? "is-loss" : ""}`}>
                {hidden ? "•••" : `−${formatPrem(metrics.maxDdUsd)}`}
              </div>
              <span className="dn-kpi-sub">{hidden ? "•••" : `${metrics.maxDdPct.toFixed(2)}% from peak`}</span>
            </div>
            <div className="dn-kpi">
              <span className="dn-kpi-label">Ending equity</span>
              <div className="dn-kpi-value">{hidden ? "•••" : formatPrem(metrics.finalEquity)}</div>
              <span className="dn-kpi-sub">{result.rolls} roll adjustments</span>
            </div>
          </div>
          {result.source && <div className="dn-source-note">{result.source}</div>}
          {!!result.missing_dates?.length && (
            <Notice kind="info">
              Missing historical coverage for {result.missing_dates.length} dates.
              <details><summary>View missing dates</summary>{result.missing_dates.join(", ")}</details>
            </Notice>
          )}
          <div className="dn-sessions">
            {result.sessions.map((session, idx) => {
              const enriched = enrichSessionEvents(session.events ?? []);
              const rollCount = enriched.filter(e => e.reason === "premium_3x").length;
              const totalGross = typeof session.gross === "number"
                ? session.gross
                : enriched.reduce((sum, e) => sum + (typeof e.gross === "number" ? e.gross : 0), 0);
              const totalFees = typeof session.fees === "number"
                ? session.fees
                : enriched.reduce((sum, e) => sum + (typeof e.fees === "number" ? e.fees : 0), 0);
              const totalNet = typeof session.net === "number"
                ? session.net
                : enriched.reduce((sum, e) => sum + e.net, 0);
              return (
                <details key={session.expiry ?? idx} className="dn-session">
                  <summary className="dn-session-summary">
                    <div className="dn-session-left">
                      <span className="dn-chevron" aria-hidden="true">▸</span>
                      <span className="dn-session-title">
                        Expiry {session.expiry ? formatIst(session.expiry) : `#${idx + 1}`}
                      </span>
                      <span className="dn-session-meta">
                        {typeof session.initial_credit_usd === "number" && <>Credit {formatPrem(session.initial_credit_usd)} · </>}
                        {rollCount} rolls · {enriched.length} legs
                      </span>
                    </div>
                    <div className="dn-session-right">
                      <span className="dn-metric"><span className="dn-metric-label">Booked</span><Money value={totalGross} masked={hidden} /></span>
                      <span className="dn-metric"><span className="dn-metric-label">Fees</span>{formatPrem(totalFees)}</span>
                      <span className="dn-metric"><span className="dn-metric-label">Net</span><Money value={totalNet} masked={hidden} /></span>
                      {session.status && <Pill tone={session.status === "closed" ? "gain" : "neutral"}>{session.status}</Pill>}
                    </div>
                  </summary>
                  <div className="dn-session-body">
                    {enriched.length > 0 ? trades(enriched, hidden) : <p className="dn-empty">No executed legs recorded for this session.</p>}
                  </div>
                </details>
              );
            })}
          </div>
        </Panel>
      );
    })()}
  </div>;
}
