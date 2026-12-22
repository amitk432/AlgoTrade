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
import "../design/pages/mt5.css";
import "../design/pages/algo.css";


const StrategyIdeas = import.meta.env.VITE_APP_MODE === "algo"
  ? (_props: ComponentProps<typeof import("../components/backtesting/StrategyIdeas").StrategyIdeas>) => null
  : lazy(() => import("../components/backtesting/StrategyIdeas").then(m => ({default: m.StrategyIdeas})));

type Strategy = { id: number; name: string; symbol: string; is_active: boolean; entry_time_ist: string; lots_per_leg: number; last_message: string | null; execution_mode: string; combined_stop_loss_usd: number; combined_sl_unit: string; combined_take_profit_usd: number; combined_tp_unit: string };
type Trade = { symbol: string; entry: number; exit: number; net: number; reason: string; method: string };
type Cycle = { id: number; algo_id:number; mode:string; algo_name: string; call_symbol: string; put_symbol: string; status: string; net_pnl_usd: number; orders: Trade[]; exit_thresholds?: { pending?: {symbol:string; client_order_id:string; filled_lots?:number; order_id?:number}[] } };
type HistoricalJob = { job_id: string; status: "running" | "completed" | "failed" | "cancelled"; processed: number; total: number; unit?:string; date: string | null; result?: Replay; error?: string };
type Replay = { closed_sessions: number; incomplete_sessions: number; net_pnl_usd: number; rolls: number; source?: string; missing_dates?: string[]; sessions: { events: Trade[] }[] };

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
  const [expiryMode, setExpiryMode] = useState<"daily" | "next_day" | "weekly">("daily");
  const [targetDelta, setTargetDelta] = useState("0.25");
  const [rollRatio, setRollRatio] = useState("3");
  const [entry,setEntry] = useState("09:30");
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
  function trades(rows: Trade[]) {
    return <div className="mt5-table"><table><thead><tr><th>Contract</th><th>Sell</th><th>Buy</th><th>Net P&L</th><th>Selection</th><th>Reason</th></tr></thead><tbody>{rows.map((row, i) => <tr key={i}><td>{row.symbol}</td><td>{row.entry}</td><td>{row.exit}</td><td><Money value={row.net} masked={hidden}/></td><td>{row.method.replaceAll("_", " ")}</td><td>{row.reason.replaceAll("_", " ")}</td></tr>)}</tbody></table></div>;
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
      <form className="mt5-account-form" onSubmit={submit}>
        <div className="mt5-fields">
          <label>Asset<CustomSelect ariaLabel="Asset" value={asset} onChange={value => {setAsset(value); setResult(null);}} options={[{value:"BTC",label:"BTC options"},{value:"XAUT",label:"Gold options"}]}/></label>
          {tab==="history" && <><label>Expiry cycle<CustomSelect ariaLabel="Expiry cycle" value={expiryMode} onChange={v => setExpiryMode(v as "daily" | "next_day" | "weekly")} options={[{value:"daily",label:"Daily (same-day)"},{value:"next_day",label:"Next day"},{value:"weekly",label:"Weekly (Friday)"}]}/></label>
          <label>Target delta (each side)<input type="number" name="target_delta" min="0.05" max="0.50" step="0.01" required value={targetDelta} onChange={e=>setTargetDelta(e.target.value)}/></label>
          <label>Roll ratio (× lower leg)<input type="number" name="roll_ratio" min="1.2" max="10" step="0.1" required value={rollRatio} onChange={e=>setRollRatio(e.target.value)}/></label></>}
          {tab==="paper" && <><label>Strategy name<input name="name" required maxLength={120} defaultValue="Same-day Delta Neutral"/></label><label>Execution mode<CustomSelect ariaLabel="Execution mode" value={mode} onChange={setMode} options={[{value:"paper",label:"Paper simulation"},...(liveEnabled?[{value:"live",label:"Live orders"}]:[])]}/></label>{mode==="live"&&<label>Type ENABLE DELTA NEUTRAL LIVE<input name="confirmation" required pattern="ENABLE DELTA NEUTRAL LIVE"/></label>}<label>Entry time (IST)<CustomTimePicker name="entry" ariaLabel="Entry time (IST)" value={entry} onChange={setEntry} required/></label></>}
          <label>Lots per leg<input type="number" name="lots" min={1} max={10000} required defaultValue={1}/></label>
          <label>Stop loss unit<CustomSelect ariaLabel="Stop loss unit" value={stopUnit} onChange={setStopUnit} options={[{value:"percent",label:"% of initial premium"},{value:"usd",label:"USD"}]}/></label>
          <label>Stop loss ({stopUnit==="percent"?"%":"USD"})<input type="number" name="loss" min=".01" step=".01" required value={loss} onChange={e=>setLoss(e.target.value)}/></label>
          <label>Target (% of initial premium)<input type="number" name="target" min="0" step=".01" required value={target} onChange={e=>setTarget(e.target.value)}/></label>
          {tab==="history" && <><label>Historical data<CustomSelect ariaLabel="Historical data" value={historySource} onChange={setHistorySource} options={[{value:"exchange",label:"Delta historical candles"},{value:"file",label:"Import quote snapshots"}]}/></label>{historySource==="exchange"?<><label>Start date<DateField name="start" ariaLabel="Start date" required/></label><label>End date<DateField name="end" ariaLabel="End date" required/></label><label>Entry time (IST)<CustomTimePicker name="entry" ariaLabel="Entry time (IST)" value={entry} onChange={setEntry} required/></label></>:<label>Historical snapshots (JSON)<input name="file" type="file" accept=".json,application/json" required/></label>}</>}
        </div>
        <Notice kind="info">Sells ~{targetDelta}Δ Call &amp; Put on the <strong>{expiryMode === "weekly" ? "weekly (Friday)" : expiryMode === "next_day" ? "next-day" : "daily"}</strong> expiry. When one leg hits {rollRatio}× the cheaper profitable leg, buys back the cheaper leg and re-sells the same side at matching delta. Stop loss ({loss}{stopUnit === "percent" ? "%" : " USD"}) and take profit ({target}%) are measured against total initial CE + PE premium received (after fees).</Notice>
        <button type="submit" className="primary" disabled={busy||job?.status==="running"}>{busy?"Working…":job?.status==="running"?"Replay running…":tab==="paper"?"Save paused strategy":"Run replay"}</button>
      </form>
      {tab==="history" && <BacktestProgress busy={busy||job?.status==="running"} complete={job?.status==="completed"}
        progress={job ? {processed:job.processed,total:job.total,unit:job.unit ?? "sessions"} : null} label="Preparing historical replay…"/>}
      {tab==="history" && job?.status==="running" && <div className="mt5-account-detail"><button className="secondary" onClick={async()=>{try{setJob((await api.delete(`/delta-neutral/historical/${job.job_id}`)).data);}catch(e){setError(requestError(e,"Unable to cancel replay."));}}}>Cancel replay</button></div>}
    </Panel>
    {tab==="paper" && <><Panel title="Saved strategies">{strategies.length===0?<p>No strategies configured.</p>:strategies.map(item=><div key={item.id} className="mt5-connection-choice"><strong>{item.name}</strong><span>{item.symbol} · {item.entry_time_ist} IST · {item.lots_per_leg} lots · {item.execution_mode}</span><span>SL {item.combined_stop_loss_usd}{item.combined_sl_unit==="percent"?"%":" USD"} · Target {item.combined_tp_unit==="percent"&&item.combined_take_profit_usd>0?`${item.combined_take_profit_usd}%`:"Off"}</span><Pill tone={item.is_active?"gain":"neutral"}>{item.is_active?"Active":"Paused"}</Pill><span>{item.last_message}</span><button className="secondary" onClick={()=>void toggle(item)}>{item.is_active?"Pause":item.execution_mode==="live"?"Activate live":"Activate paper"}</button></div>)}</Panel>
    <Panel title="Trade cycles">{cycles.map(c=><div key={c.id} className="mt5-account-detail"><h3>{c.algo_name} · {c.status}</h3><p>{c.call_symbol} / {c.put_symbol} · <Money value={c.net_pnl_usd} masked={hidden}/></p>{c.exit_thresholds?.pending&&<Notice kind="error">Execution requires review. Check actual exchange positions and orders. {c.exit_thresholds.pending.map(order=><div key={order.client_order_id}>{order.symbol} · {order.client_order_id} · filled {order.filled_lots??"unknown"}</div>)}</Notice>}{(c.status==="open"&&c.mode==="live"&&c.exit_thresholds?.pending)&&<button className="secondary" onClick={()=>confirm.ask({title:"Confirm exchange is flat",tone:"warning",description:"Verify related orders and positions on the exchange. The unresolved cycle will be archived without treating unverified P&L as realized.",requireText:"VERIFIED FLAT",confirmLabel:"Verify and archive",onConfirm:async()=>{await api.post(`/delta-neutral/${c.algo_id}/acknowledge-flat?confirmation=VERIFIED%20FLAT`);await refresh();}})}>Acknowledge flat</button>}{trades(c.orders)}</div>)}</Panel></>}
    {confirm.dialog}
    {tab==="history" && result && <Panel title="Replay results">{result.source&&<p>{result.source}</p>}{!!result.missing_dates?.length&&<Notice kind="info">Missing historical coverage for {result.missing_dates.length} dates.<details><summary>View missing dates</summary>{result.missing_dates.join(", ")}</details></Notice>}<p>{result.closed_sessions} closed · {result.incomplete_sessions} incomplete · {result.rolls} adjustments · <Money value={result.net_pnl_usd} masked={hidden}/></p>{trades(result.sessions.flatMap(s=>s.events))}</Panel>}
  </div>;
}
