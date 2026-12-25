import { BacktestProgress } from "./BacktestProgress";
import { useEffect, useState, type FormEvent } from 'react';
import { CustomSelect } from '../ui/CustomSelect';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { api } from '../../api/axios';
import { Money, Panel, StatStrip } from '../../design/Glass';
import { Notice } from '../ui/Workspace';
import { StrategyIdeas } from './StrategyIdeas';
import { useBalanceVisibility } from '../ui/BalanceVisibility';
import { downloadCsv } from '../../utils/csv';
import { formatBacktestDuration } from '../../utils/date';
import { Area, AreaChart, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';
import '../../design/pages/mt5.css';

const base = '/backtests/mt5';
type Dataset = { dataset_id: string; server_alias?: string; exported_at_utc?: string; source: string; broker: string; timeframe: string; first: number; last: number; start: number; end: number; rows: number; gaps: number; partial: boolean; spec: { symbol: string; volume_min: string; volume_step: string; volume_max: string; profit_currency: string; calc_mode?: string; margin_currency?: string; contract_size?: string | number; point?: string | number } };
type Trade = { initial_stop?: number; initial_target?: number; final_stop?: number; trailed?: boolean; symbol: string; side: string; lots: number; opened: number; closed: number; entry: number; exit: number; gross: number; commission: number; swap: number; net: number; reason: string };
type Result = { candles?: [number,number,number,number,number][]; source?: string; symbol?: string; timeframe?: string; monthly_returns?: {month:string; return_pct:number | null}[]; costs?: {commission:number;swap_signed:number;spread_estimate?:number;slippage_estimate?:number}; run_id: string; dataset_sha256: string; metrics: Record<string, number | null>; equity: [number, number][]; trades: Trade[]; quality: { warnings: string[]; partial: boolean; gaps: number; ambiguous_bars: number; rejected_entries: number } };
type Saved = { run_id: string; title: string; run_by: { name: string } };
type DisplayTimezone = 'UTC' | 'Asia/Kolkata';
const offsetSeconds = (zone: DisplayTimezone) => zone === 'Asia/Kolkata' ? 19800 : 0;
const date = (stamp: number, zone: DisplayTimezone = 'UTC') => new Date((stamp + offsetSeconds(zone)) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const minutes: Record<string,number> = { M1:1, M5:5, M15:15, M30:30, H1:60, H4:240, D1:1440 };
const timezone = 'Asia/Kolkata';
/* Numeric columns of the trades table: right aligned, and masked in privacy mode. */
const MT5_NUM = [2,5,6,7,8,9,10,11,12,13];

function PriceChart({candles, trades}: Required<Pick<Result, 'candles' | 'trades'>>) {
  const bars = candles.slice(-60);
  const high = Math.max(...bars.map(b=>b[2]));
  const low = Math.min(...bars.map(b=>b[3]));
  const y = (price:number) => 20 + 158 * (high-price)/(high-low || 1);
  const entries = new Map(trades.map(t=>[t.opened,t.side]));
  return <figure className="mt5-chart">
    <figcaption>Last {bars.length} candles · {date(bars[0][0], timezone)} – {date(bars[bars.length-1][0], timezone)} IST · Arrows mark entries</figcaption>
    <svg role="img" aria-label="Price candles and trade entries" viewBox="0 0 900 200">
      {[high,(high+low)/2,low].map((v,i)=><g key={i}><path d={'M0 '+y(v)+' h812'} stroke="currentColor" opacity=".15"/><text x="818" y={y(v)+4} fill="currentColor" fontSize="12">{Number(v.toPrecision(8))}</text></g>)}
      {bars.map(([stamp,o,h,l,c],i)=>{
        const x = (i+.5)*806/bars.length;
        const color = c>=o ? 'var(--gain)' : 'var(--loss)';
        const side = entries.get(stamp);
        return <g key={stamp}><title>{date(stamp,timezone)} IST · O {o} H {h} L {l} C {c} {side}</title>
          <path d={'M'+x+' '+y(h)+' V'+y(l)} stroke={color} strokeWidth="1.6"/>
          <rect x={x-4} y={y(Math.max(c,o))} width="8" height={Math.max(1.5,Math.abs(y(o)-y(c)))} fill={color}/>
          {side && <text x={x} y={side==='long'?y(l)+16:y(h)-5} textAnchor="middle" fill="currentColor">{side==='long'?'↑':'↓'}</text>}
        </g>;
      })}
    </svg>
  </figure>;
}
const errorMessage = (error: unknown) => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : 'Request failed. Check inputs and MT5 worker availability.';
};

export default function Mt5Backtest({ authorized }: { authorized: boolean }) {
  const confirm = useConfirmDialog();
  const [interval, setIntervalChoice] = useState('');
  const [direction, setDirection] = useState('both');
  const [trailing, setTrailing] = useState(false);
  const [ema, setEma] = useState(false);
  const [rsi, setRsi] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selected, setSelected] = useState('');
  const [saved, setSaved] = useState<Saved[]>([]);
  const [job, setJob] = useState('');
  const [state, setState] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [hidden] = useBalanceVisibility();
  const dataset = datasets.find(d => d.dataset_id === selected);
  const timeframe = interval || dataset?.timeframe || '';
  const native = minutes[dataset?.timeframe ?? ''];
  const frames = Object.entries(minutes).filter(([,m]) => m % native === 0 && (dataset?.rows ?? 0)*native >= 3*m);
  const leverage = dataset?.spec.calc_mode === 'CFD' ? 1 : 100;
  const refresh = async () => setSaved((await api.get<Saved[]>(`${base}/runs`)).data);

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    api.get<{ enabled: boolean }>(`${base}/status`).then(async ({ data }) => {
      if (!active) return;
      setEnabled(data.enabled);
      if (!data.enabled) return;
      const [catalog, runs] = await Promise.all([api.get<Dataset[]>(`${base}/datasets`), api.get<Saved[]>(`${base}/runs`)]);
      if (active) { setDatasets(catalog.data); setSelected(catalog.data[0]?.dataset_id ?? ''); setSaved(runs.data); }
    }).catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [authorized]);

  useEffect(() => {
    if (!job) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const { data } = await api.get<{ state: string; run_id?: string; error?: string; progress?: string }>(`${base}/jobs/${job}`);
        if (!active) return;
        setState(data.state); setProgress(data.progress == null ? null : Number(data.progress));
        if (data.state === 'succeeded' && data.run_id) {
          const response = await api.get<Result>(`${base}/runs/${data.run_id}`);
          if (active) { setResult(response.data); setPage(0); setJob(''); await refresh(); }
        } else if (data.state === 'failed') { setError(data.error || 'Replay failed'); setJob(''); }
        else timer = setTimeout(poll, 800);
      } catch (e) { if (active) { setError(errorMessage(e)); setJob(''); setState('failed'); } }
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [job]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (k: string) => String(form.get(k) ?? '');
    if (!dataset) return;
    if (form.has('cancelTarget') && Number(value('trigger')) >= Number(value('reward'))) {
      setError('To switch off TP, start trailing below your target R.');
      return;
    }
    setError(''); setResult(null); setProgress(null); setState('submitting');
    try {
      const config = {
        dataset_id: selected, start: dataset.start, end: dataset.end, display_timezone: timezone,
        strategy: 'three_candle', timeframe, direction, entry_ticks: Number(value('ticks')),
        stop: value('stop') || null, reward_r: value('reward'), trail_r: trailing ? value('trigger') : null,
        disable_tp_on_trailing: trailing && form.has('cancelTarget'),
        ema_period: ema ? Number(value('ema')) : null, rsi_period: rsi ? Number(value('rsi')) : null,
        balance: '1000', lots: '1', spread: '0', spread_mode: 'prior_bar',
        slippage: '0', commission: '0', swap_long: '0', swap_short: '0',
        rollover_timezone: 'UTC', rollover_time: '00:00', triple_day: 2, leverage, margin_rate: '1', strict: false,
      };
      const { data } = await api.post<{ job_id: string }>(`${base}/run`, config);
      setJob(data.job_id); setState('queued');
    } catch (e) { setError(errorMessage(e)); setState('failed'); }
  }

  if (!authorized) return <Notice kind="info">Sign in to access private MT5 snapshots.</Notice>;
  if (enabled === false) return <Notice kind="info">MT5 is disabled. Enable MT5_ENABLED on the local backend and start the dedicated research worker.</Notice>;
  return <div className="mt5-workspace">
    {confirm.dialog}
    {error && <Notice kind="error">{error}</Notice>}
    {dataset && <StrategyIdeas key={selected} market="MT5 replay" context={{
      symbol: dataset.spec.symbol, timeframe, bars: dataset.rows, gaps: dataset.gaps,
      source: dataset.source, metrics: result?.metrics, costs: result?.costs,
    }} candidates={[
      {title:'Price action', values:'No indicator filters', apply:()=>{ setEma(false); setRsi(false); }},
      {title:'Trend confirmation', values:'EMA filter', apply:()=>{ setEma(true); setRsi(false); }},
      {title:'Momentum confirmation', values:'RSI filter', apply:()=>{ setEma(false); setRsi(true); }},
      {title:'Trend and momentum', values:'EMA and RSI filters', apply:()=>{ setEma(true); setRsi(true); }},
    ]} />}
    <Panel title="Three-candle breakout" subtitle="The second candle breaks the first high or low, even with just a wick. The third opens inside the second and breaks in the same direction.">
      {enabled === null ? <p>Checking availability…</p> : !dataset ? <p>No authorized snapshots. Import a validated snapshot to start.</p> :
      <form key={selected} onSubmit={submit} className="mt5-replay">
        <div className="mt5-fields">
          <label>Dataset<CustomSelect ariaLabel="Dataset" value={selected} disabled={!!job}
            onChange={id=>{setSelected(id); setIntervalChoice(''); setResult(null); setError('');}}
            options={datasets.map(d=>({value:d.dataset_id,label:[d.broker,d.spec.symbol,d.timeframe,date(d.first).slice(0,10)].join(' · ')}))}/></label>
          <label>Timeframe<CustomSelect ariaLabel="Timeframe" value={timeframe} options={frames.map(([value])=>({value,label:value}))} onChange={setIntervalChoice}/></label>
          <label>Entry direction<CustomSelect ariaLabel="Entry direction" value={direction} onChange={setDirection} options={[
            {value:'both',label:'Buy and sell'},{value:'long',label:'Buy only'},{value:'short',label:'Sell only'}]}/></label>
        </div>
        <div className="mt5-fields">
          <label>Entry buffer (ticks)<input type="number" min="1" max="10000" name="ticks" required defaultValue="1"/></label>
          <label>Stop loss (points)<input type="number" min="0.00000001" max="1000000" step="any" name="stop" placeholder="Previous low / high"/></label>
          <label>Take profit (R)<input type="number" name="reward" min=".01" max="100" step="any" defaultValue="2" required/></label>
        </div>
        <p className="mt5-help">Leave SL blank to use the previous low for buys or high for sells. A target of 2R is twice the initial risk.</p>
        <div className="mt5-actions">
          <label className="mt5-check"><input type="checkbox" checked={trailing} onChange={e=>setTrailing(e.target.checked)}/>Trailing stop</label>
          <label className="mt5-check"><input type="checkbox" checked={ema} onChange={e=>setEma(e.target.checked)}/>EMA</label>
          <label className="mt5-check"><input type="checkbox" checked={rsi} onChange={e=>setRsi(e.target.checked)}/>RSI</label>
        </div>
        {(trailing || ema || rsi) && <div className="mt5-fields">
          {trailing && <div>
            <label>Start trailing (R)<input name="trigger" type="number" required defaultValue="1" min=".01" max="100" step="any"/>Trail by 1R from the next candle.</label>
            <label className="mt5-check"><input name="cancelTarget" type="checkbox"/>Disable TP when trailing starts</label>
          </div>}
          {ema && <label>EMA period<input name="ema" type="number" required min="2" max="500" defaultValue="20"/>Buy above EMA, sell below.</label>}
          {rsi && <label>RSI period<input name="rsi" type="number" required min="2" max="500" defaultValue="14"/>Buy above 50, sell below.</label>}
        </div>}
        <div className="mt5-actions">
          <button className="primary" disabled={!frames.length || !!job || state==='submitting'} type="submit">{job ? 'Replaying…' : 'Run backtest'}</button>
          <small className="mt5-help">{dataset.source === 'synthetic' ? 'Synthetic fixture · ' : ''}{dataset.rows.toLocaleString()} bars · {date(dataset.first)} – {date(dataset.last)} UTC · {dataset.gaps} gaps</small>
        </div>
        <BacktestProgress busy={!!job || state==="submitting"} complete={state==="succeeded"} progress={progress}
          label={state==="running" ? "Processing MT5 candles…" : "Preparing MT5 replay…"}/>
        {!frames.length && <p role="alert">Select a dataset with at least three complete bars.</p>}
        <small className="mt5-help">Simulation · $1,000 · 1 lot · {leverage}× leverage · Duration: {formatBacktestDuration(date(dataset.start, timezone).slice(0, 10), date(dataset.end, timezone).slice(0, 10))} · Prior candle spread · Zero commission, fee, swap and slippage. Incomplete intervals are skipped.</small>
      </form>}
    </Panel>
    {result && <Panel title="Replay results" subtitle={`${result.source === "synthetic" ? "Synthetic fixture · " : ""}${result.symbol ?? ""} ${result.timeframe ?? ""} · ${result.run_id}`} action={<button type="button" className="secondary" disabled={hidden} onClick={() => downloadCsv(result.trades, `${result.run_id}.csv`)}>Export trades CSV</button>}>
      <StatStrip items={[{label:'Net P&L',value:<Money value={result.metrics.net_pnl} masked={hidden}/>},{label:'Return',value:hidden?'••••':`${result.metrics.return_pct?.toFixed(2)}%`},{label:'Drawdown',value:hidden?'••••':`${result.metrics.max_drawdown_pct?.toFixed(2)}%`},{label:'Trades',value:result.metrics.trade_count},{label:'Win rate',value:result.metrics.win_rate_pct?.toFixed(2) ?? '—'},{label:'Profit factor',value:result.metrics.profit_factor?.toFixed(2) ?? '—'},{label:'Sharpe',value:result.metrics.sharpe?.toFixed(2) ?? '—'}]}/>
      {!hidden && !!result.candles?.length && <PriceChart candles={result.candles} trades={result.trades}/>}
      {result.costs && <p>Commission <Money value={result.costs.commission} masked={hidden} /> · Signed swap <Money value={result.costs.swap_signed} masked={hidden} /> · Embedded spread <Money value={result.costs.spread_estimate} masked={hidden} /> · Embedded slippage <Money value={result.costs.slippage_estimate} masked={hidden} /></p>}
      <p>{result.quality.warnings.join(' ')} · {result.quality.gaps} gaps · {result.quality.ambiguous_bars} ambiguous bars · {result.quality.rejected_entries} rejected entries</p>
      {!hidden && <ResponsiveContainer width="100%" height={220}><AreaChart data={result.equity.map(([stamp,value])=>({stamp:date(stamp, timezone),value}))}><XAxis dataKey="stamp" hide/><YAxis/><Tooltip/><Area dataKey="value" name="Equity USD" stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.15} /></AreaChart></ResponsiveContainer>}
      {result.monthly_returns?.length ? <div className="mt5-table"><table><caption>Monthly returns (UTC)</caption><thead><tr><th scope="col">Month</th><th scope="col" className="num">Return</th></tr></thead><tbody>{result.monthly_returns.map(m=><tr key={m.month}><td>{m.month}</td><td className="num">{hidden?'••••':m.return_pct == null?'—':`${m.return_pct.toFixed(2)}%`}</td></tr>)}</tbody></table></div> : null}
      <div className="mt5-table"><table><thead><tr>{['Symbol','Side','Lots','Opened (IST)','Closed (IST)','Entry','Initial SL','Initial TP','Final SL','Exit','Gross USD','Commission','Swap','Net USD','Reason'].map((label,j)=><th scope="col" key={label} className={MT5_NUM.includes(j)?"num":undefined}>{label}</th>)}</tr></thead><tbody>{result.trades.slice(page*50,page*50+50).map((t,i)=><tr key={i}>{[t.symbol,t.side,t.lots,date(t.opened, timezone),date(t.closed, timezone),t.entry,t.initial_stop ?? '—',t.initial_target ?? '—',t.final_stop ?? '—',t.exit,t.gross.toFixed(2),t.commission.toFixed(2),t.swap.toFixed(2),t.net.toFixed(2),t.reason].map((v,j)=><td key={j} className={MT5_NUM.includes(j)?"num":undefined}>{hidden && MT5_NUM.includes(j)?'••••':v}</td>)}</tr>)}</tbody></table></div>
      <button className="secondary" disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button> <button className="secondary" disabled={(page+1)*50>=result.trades.length} onClick={()=>setPage(p=>p+1)}>Next</button>
    </Panel>}
    {enabled && <Panel title="Saved MT5 runs" subtitle="Private to the creator; automatically saved on success">
      {saved.length === 0 && <p>No saved MT5 runs.</p>}
      {saved.map(r=><div className="mt5-saved" key={r.run_id}><span>{r.title} · {r.run_by.name}</span><button className="secondary" onClick={async()=>{try {setResult((await api.get<Result>(`${base}/runs/${r.run_id}`)).data);setPage(0);}catch(e){setError(errorMessage(e));}}}>Open</button><button className="secondary" onClick={()=>confirm.ask({title:'Delete this saved MT5 run?', tone:'danger', confirmLabel:'Delete', onConfirm:async()=>{
        await api.delete(`${base}/runs/${r.run_id}`); if(result?.run_id===r.run_id)setResult(null); await refresh();
      }})}>Delete</button></div>)}
    </Panel>}
  </div>;
}
