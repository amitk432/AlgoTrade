import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api/axios';
import { Money, Panel, StatStrip } from '../../design/Glass';
import { Notice } from '../ui/Workspace';
import { StrategyIdeas } from './StrategyIdeas';
import { useBalanceVisibility } from '../ui/BalanceVisibility';
import { downloadCsv } from '../../utils/csv';
import { Area, AreaChart, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';
import '../../design/pages/mt5.css';

const base = '/backtests/mt5';
type Dataset = { dataset_id: string; server_alias?: string; exported_at_utc?: string; source: string; broker: string; timeframe: string; first: number; last: number; start: number; end: number; rows: number; gaps: number; partial: boolean; spec: { symbol: string; volume_min: string; volume_step: string; volume_max: string; profit_currency: string; calc_mode?: string; margin_currency?: string; contract_size?: string | number; point?: string | number } };
type Trade = { symbol: string; side: string; lots: number; opened: number; closed: number; entry: number; exit: number; gross: number; commission: number; swap: number; net: number; reason: string };
type Result = { source?: string; symbol?: string; timeframe?: string; monthly_returns?: {month:string; return_pct:number | null}[]; costs?: {commission:number;swap_signed:number;spread_estimate?:number;slippage_estimate?:number}; run_id: string; dataset_sha256: string; metrics: Record<string, number | null>; equity: [number, number][]; trades: Trade[]; quality: { warnings: string[]; partial: boolean; gaps: number; ambiguous_bars: number; rejected_entries: number } };
type Saved = { run_id: string; title: string; run_by: { name: string } };
type DisplayTimezone = 'UTC' | 'Asia/Kolkata';
const offsetSeconds = (zone: DisplayTimezone) => zone === 'Asia/Kolkata' ? 19800 : 0;
const date = (stamp: number, zone: DisplayTimezone = 'UTC') => new Date((stamp + offsetSeconds(zone)) * 1000).toISOString().slice(0, 16);
const epoch = (value: string, zone: DisplayTimezone) => Date.parse(value + 'Z') / 1000 - offsetSeconds(zone);
const errorMessage = (error: unknown) => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : 'Request failed. Check inputs and MT5 worker availability.';
};

export default function Mt5Backtest({ authorized }: { authorized: boolean }) {
  const [ema, setEma] = useState({strategy: "hold", fast: "10", slow: "30"});
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selected, setSelected] = useState('');
  const [timezone, setTimezone] = useState<DisplayTimezone>('Asia/Kolkata');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [saved, setSaved] = useState<Saved[]>([]);
  const [job, setJob] = useState('');
  const [state, setState] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [hidden] = useBalanceVisibility();
  const dataset = datasets.find(d => d.dataset_id === selected);
  useEffect(() => {
    if (dataset) { setStart(date(dataset.start, timezone)); setEnd(date(dataset.end, timezone)); }
    // Dataset changes reset date bounds; timezone changes convert the existing selected interval.
  }, [dataset]);
  function changeTimezone(next: DisplayTimezone) {
    setStart(start ? date(epoch(start, timezone), next) : '');
    setEnd(end ? date(epoch(end, timezone), next) : '');
    setTimezone(next);
  }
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
        else timer = setTimeout(poll, 1500);
      } catch (e) { if (active) { setError(errorMessage(e)); setJob(''); } }
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [job]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (k: string) => String(form.get(k) ?? '');
    setError(''); setResult(null); setProgress(null); setState('submitting');
    try {
      const config = { dataset_id: selected, start: epoch(start, timezone), end: epoch(end, timezone), display_timezone: timezone,
        strategy: value('strategy'), direction: value('direction'), spread_mode: value('spread_mode'), fast: Number(value('fast')), slow: Number(value('slow')), balance: value('balance'), lots: value('lots'),
        spread: value('spread'), slippage: value('slippage'), commission: value('commission'), swap_long: value('swap_long'), swap_short: value('swap_short'),
        rollover_timezone: value('rollover_timezone'), rollover_time: value('rollover_time'), triple_day: Number(value('triple_day')), leverage: value('leverage'), margin_rate: value('margin_rate'),
        stop: value('stop') || null, target: value('target') || null, strict: form.has('strict') };
      const { data } = await api.post<{ job_id: string }>(`${base}/run`, config);
      setJob(data.job_id); setState('queued');
    } catch (e) { setError(errorMessage(e)); setState('failed'); }
  }

  if (!authorized) return <Notice kind="info">Sign in to access private MT5 snapshots.</Notice>;
  if (enabled === false) return <Notice kind="info">XM / MT5 research is disabled. Enable MT5_ENABLED on the local backend and start the dedicated research worker.</Notice>;
  const field = (name: string, label: string, min = '0', optional = false) => <label key={name}>{label}<input name={name} type="number" step="any" min={min} required={!optional} /></label>;
  return <div className="mt5-workspace">
    {error && <Notice kind="error">{error}</Notice>}
    {dataset && <StrategyIdeas key={selected} market="MT5 replay" context={{
      symbol: dataset.spec.symbol, timeframe: dataset.timeframe, bars: dataset.rows, gaps: dataset.gaps,
      source: dataset.source, metrics: result?.metrics, costs: result?.costs,
    }} candidates={[[5, 15], [10, 30], [20, 50], [50, 100]].filter(([,slow]) => slow < dataset.rows)
      .map(([fast, slow]) => ({
        title: "EMA crossover " + fast + "/" + slow,
        values: "Fast EMA " + fast + " · Slow EMA " + slow,
        apply: () => setEma({strategy: "ema_cross", fast: String(fast), slow: String(slow)}),
      }))} />}
    <Panel title="Historical snapshots" subtitle="Validated immutable candles for historical replay">
      {enabled === null ? <p>Checking availability…</p> : !datasets.length ? <p>No authorized snapshots. Import a validated snapshot using the local operator CLI.</p> : <>
        <label>Dataset<select value={selected} onChange={e => { setSelected(e.target.value); setResult(null); }} disabled={!!job}>{datasets.map(d => <option key={d.dataset_id} value={d.dataset_id}>{d.broker} · {d.spec.symbol} · {d.timeframe} · {date(d.first)} UTC</option>)}</select></label>
        {dataset && <p>{dataset.source === 'synthetic' ? 'Synthetic fixture · ' : ''}{dataset.rows.toLocaleString()} bars · {date(dataset.first)} to {date(dataset.last)} UTC · {dataset.gaps} unknown gaps · {dataset.partial ? 'Partial coverage' : 'Continuous coverage'}</p>}
        {dataset && <p>{dataset.server_alias ? `Server ${dataset.server_alias} · ` : ''}{dataset.exported_at_utc ? `Exported ${dataset.exported_at_utc} · ` : ''}{dataset.spec.profit_currency} profit currency · {dataset.spec.calc_mode ?? 'Contract mode'} · Volume {dataset.spec.volume_min}–{dataset.spec.volume_max}, step {dataset.spec.volume_step}</p>}
      </>}
    </Panel>
    {dataset && <Panel title="Strategy configuration" subtitle="USD virtual account · fixed lots · modeled costs · historical dates">
      <form key={selected} onSubmit={submit}>
        <div className="mt5-fields">
          <label>Date timezone<select value={timezone} onChange={e => changeTimezone(e.target.value as DisplayTimezone)}><option value="Asia/Kolkata">India (IST)</option><option value="UTC">UTC</option></select></label>
          <label>Start ({timezone === 'UTC' ? 'UTC' : 'IST'})<input type="datetime-local" name="start" value={start} onChange={e => setStart(e.target.value)} required /></label>
          <label>End ({timezone === 'UTC' ? 'UTC' : 'IST'}, exclusive)<input type="datetime-local" name="end" value={end} onChange={e => setEnd(e.target.value)} required /></label>
          <label>Strategy<select name="strategy" value={ema.strategy} onChange={e => setEma({...ema, strategy: e.target.value})}><option value="hold">Buy and hold</option><option value="ema_cross">EMA crossover (long / short)</option></select></label>
          <label>EMA direction<select name="direction"><option value="both">Long & short</option><option value="long">Long only</option><option value="short">Short only</option></select></label>
          <label>Fast EMA<input type="number" name="fast" value={ema.fast} onChange={e => setEma({...ema, fast: e.target.value})} min={2} required /></label>
          <label>Slow EMA<input type="number" name="slow" value={ema.slow} onChange={e => setEma({...ema, slow: e.target.value})} min={3} required /></label>
          {field('balance', 'Virtual balance (USD)', '0.01')}{field('lots', 'Volume (lots)', dataset.spec.volume_min)}
          <label>Spread model<select name="spread_mode"><option value="fixed">Fixed points</option><option value="prior_bar">Prior closed bar</option></select></label>{field('spread', 'Fixed / first-bar spread (points)')}{field('slippage', 'Slippage (points)')}{field('commission', 'Commission (USD/lot/side)')}
          {field('swap_long', 'Long swap (signed USD/lot)', '-100000')}{field('swap_short', 'Short swap (signed USD/lot)', '-100000')}
          <label>Rollover timezone<input name="rollover_timezone" placeholder="e.g. UTC" required /></label>
          <label>Rollover local time<input type="time" name="rollover_time" required /></label>
          <label>Triple swap weekday<select name="triple_day">{['Monday','Tuesday','Wednesday','Thursday','Friday'].map((d,i) => <option key={d} value={i}>{d}</option>)}</select></label>
          {field('leverage', 'Assumed leverage', '1')}{field('margin_rate', 'Margin rate multiplier', '0.01')}{field('stop', 'Stop loss (points, optional)', '0.01', true)}{field('target', 'Take profit (points, optional)', '0.01', true)}
        </div>
        <p>Enter explicit costs, including zero where assumed. Historical contract changes and broker stop-out are not modeled.</p>
        <label className="mt5-check"><input type="checkbox" name="strict" defaultChecked /> Require continuous coverage</label>
        <button className="primary" disabled={!!job || state === 'submitting'} type="submit">{job ? `Replay ${state}` : 'Run backtest'}</button>
        <span role="status" aria-live="polite"> {state}{job && progress !== null ? ` · ${progress}%` : ""}</span>
      </form>
    </Panel>}
    {result && <Panel title="Replay results" subtitle={`${result.source === "synthetic" ? "Synthetic fixture · " : ""}${result.symbol ?? ""} ${result.timeframe ?? ""} · ${result.run_id}`} action={<button type="button" className="secondary" disabled={hidden} onClick={() => downloadCsv(result.trades, `${result.run_id}.csv`)}>Export trades CSV</button>}>
      <StatStrip items={[{label:'Net P&L',value:<Money value={result.metrics.net_pnl} masked={hidden}/>},{label:'Return',value:hidden?'••••':`${result.metrics.return_pct?.toFixed(2)}%`},{label:'Drawdown',value:hidden?'••••':`${result.metrics.max_drawdown_pct?.toFixed(2)}%`},{label:'Trades',value:result.metrics.trade_count},{label:'Win rate',value:result.metrics.win_rate_pct?.toFixed(2) ?? '—'},{label:'Profit factor',value:result.metrics.profit_factor?.toFixed(2) ?? '—'},{label:'Sharpe',value:result.metrics.sharpe?.toFixed(2) ?? '—'}]}/>
      {result.costs && <p>Commission <Money value={result.costs.commission} masked={hidden} /> · Signed swap <Money value={result.costs.swap_signed} masked={hidden} /> · Embedded spread <Money value={result.costs.spread_estimate} masked={hidden} /> · Embedded slippage <Money value={result.costs.slippage_estimate} masked={hidden} /></p>}
      <p>{result.quality.warnings.join(' ')} · {result.quality.gaps} gaps · {result.quality.ambiguous_bars} ambiguous bars · {result.quality.rejected_entries} rejected entries</p>
      {!hidden && <ResponsiveContainer width="100%" height={220}><AreaChart data={result.equity.map(([stamp,value])=>({stamp:date(stamp, timezone),value}))}><XAxis dataKey="stamp" hide/><YAxis/><Tooltip/><Area dataKey="value" name="Equity USD" stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.15} /></AreaChart></ResponsiveContainer>}
      {result.monthly_returns?.length ? <div className="mt5-table"><table><caption>Monthly returns (UTC)</caption><thead><tr><th>Month</th><th>Return</th></tr></thead><tbody>{result.monthly_returns.map(m=><tr key={m.month}><td>{m.month}</td><td>{hidden?'••••':m.return_pct == null?'—':`${m.return_pct.toFixed(2)}%`}</td></tr>)}</tbody></table></div> : null}
      <div className="mt5-table"><table><thead><tr>{['Symbol','Side','Lots',`Opened ${timezone === 'UTC' ? 'UTC' : 'IST'}`,`Closed ${timezone === 'UTC' ? 'UTC' : 'IST'}`,'Entry','Exit','Gross USD','Commission','Swap','Net USD','Reason'].map(label=><th key={label}>{label}</th>)}</tr></thead><tbody>{result.trades.slice(page*50,page*50+50).map((t,i)=><tr key={i}>{[t.symbol,t.side,t.lots,date(t.opened, timezone),date(t.closed, timezone),t.entry,t.exit,t.gross.toFixed(2),t.commission.toFixed(2),t.swap.toFixed(2),t.net.toFixed(2),t.reason].map((v,j)=><td key={j}>{hidden && [2,5,6,7,8,9,10].includes(j)?'••••':v}</td>)}</tr>)}</tbody></table></div>
      <button className="secondary" disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button> <button className="secondary" disabled={(page+1)*50>=result.trades.length} onClick={()=>setPage(p=>p+1)}>Next</button>
    </Panel>}
    {enabled && <Panel title="Saved MT5 runs" subtitle="Private to the creator; automatically saved on success">
      {saved.length === 0 && <p>No saved MT5 runs.</p>}
      {saved.map(r=><div className="mt5-saved" key={r.run_id}><span>{r.title} · {r.run_by.name}</span><button className="secondary" onClick={async()=>{try {setResult((await api.get<Result>(`${base}/runs/${r.run_id}`)).data);setPage(0);}catch(e){setError(errorMessage(e));}}}>Open</button><button className="secondary" onClick={async()=>{if(!window.confirm('Delete this saved research run?'))return;try{await api.delete(`${base}/runs/${r.run_id}`);if(result?.run_id===r.run_id)setResult(null);await refresh();}catch(e){setError(errorMessage(e));}}}>Delete</button></div>)}
    </Panel>}
  </div>;
}
