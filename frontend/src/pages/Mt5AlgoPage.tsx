import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { useEffect, useState, type FormEvent } from 'react';
import Mt5MarketData from '../components/forms/Mt5MarketData';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHero, Panel, Pill, Money, StatStrip } from '../design/Glass';
import { Notice, requestError } from '../components/ui/Workspace';
import { CustomSelect } from '../components/ui/CustomSelect';
import { useConfirmDialog } from '../components/ui/ConfirmDialog';
import { useBalanceVisibility } from '../components/ui/BalanceVisibility';
import { getMt5Connections, type Mt5Connection } from '../api/mt5ConnectionApi';
import { activateMt5Algo, closeMt5Algo, createMt5Algo, getMt5AlgoEvents, getMt5AlgoStatus, listMt5Algos, pauseMt5Algo, pauseAllMt5Algos, acknowledgeMt5Algo, type Mt5Algo, type Mt5AlgoEvent } from '../api/mt5AlgoApi';
import '../design/pages/mt5.css';
import '../design/pages/algo.css';

const eventLabels: Record<string,string> = {
  activated:'Activated', paused:'Paused', paper_open:'Paper entry', paper_close:'Paper exit',
  execution_queued:'Broker order queued', broker_execution:'Broker execution', broker_position_reconciled:'Broker position reconciled', execution_uncertain:'Execution requires review',
};
const displayTime = (value: number | null) => value ? new Date(value*1000).toLocaleString() : '—';

export default function Mt5AlgoPage({ authorized }: { authorized: boolean }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [liveEnabled, setLiveEnabled] = useState(false);
  const [connections, setConnections] = useState<Mt5Connection[]>([]);
  const [algos, setAlgos] = useState<Mt5Algo[]>([]);
  const [selected, setSelected] = useState('');
  const [events, setEvents] = useState<Mt5AlgoEvent[]>([]);
  const [adding, setAdding] = useState(false);
  const [connectionId, setConnectionId] = useState('');
  const [symbol, setSymbol] = useState('');
  const [mode, setMode] = useState<'paper' | 'live'>('paper');
  const [direction, setDirection] = useState<'both' | 'long' | 'short'>('both');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hidden] = useBalanceVisibility();
  const confirm = useConfirmDialog();
  const [params] = useSearchParams();
  const [marketId, setMarketId] = useState(params.get('account'));
  const accounts = connections.filter(item => item.credential_configured);
  const market = accounts.find(item => item.id === marketId) ?? accounts[0];
  const configured = accounts.filter(item => item.symbols.length > 0);
  const connection = configured.find(item => item.id === connectionId);
  const current = algos.find(item => item.id === selected);

  async function refresh() {
    const data = await listMt5Algos();
    setAlgos(data);
    setSelected(previous => data.some(item=>item.id === previous) ? previous : data[0]?.id ?? '');
  }

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const status = await getMt5AlgoStatus();
        if (!active) return;
        setEnabled(status.enabled); setLiveEnabled(status.live_enabled);
        if (!status.enabled) return;
        const [accounts, strategies] = await Promise.all([getMt5Connections(),listMt5Algos()]);
        if (!active) return;
        setConnections(accounts); setAlgos(strategies);
        setSelected(previous => strategies.some(item=>item.id===previous) ? previous : strategies[0]?.id ?? '');
      } catch (e) { if (active) setError(requestError(e,'MT5 algo service unavailable.')); }
      if (active) timer=setTimeout(poll,5000);
    }
    void poll();
    return () => { active=false; clearTimeout(timer); };
  }, [authorized]);

  useEffect(() => {
    setEvents([]);
    if (!selected) return;
    let active=true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { const result=await getMt5AlgoEvents(selected); if(active)setEvents(result); }
      catch(e){if(active)setError(requestError(e,'Execution history unavailable.'));}
      if(active)timer=setTimeout(poll,5000);
    }
    void poll(); return ()=>{active=false;clearTimeout(timer);};
  }, [selected]);

  function chooseAccount(id: string) {
    setConnectionId(id); setSymbol(connections.find(item=>item.id===id)?.symbols[0] ?? '');
  }
  function openCreate() {
    const first = configured.find(item => item.id === market?.id) ?? configured[0];
    if(first) chooseAccount(first.id);
    setAdding(true);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data=new FormData(event.currentTarget); const val=(key:string)=>String(data.get(key)??'');
    setBusy(true);setError('');
    try {
      const saved=await createMt5Algo({ connection_id:connectionId,symbol,name:val('name'),mode,direction,fast:Number(val('fast')),slow:Number(val('slow')),
        lots:val('lots'),stop_points:Number(val('stop_points')),target_points:Number(val('target_points')),
        max_spread_points:val('max_spread_points'),max_slippage_points:Number(val('max_slippage_points')),
        max_loss_usd:val('max_loss_usd'),max_margin_usd:val('max_margin_usd'),paper_balance:val('paper_balance'),
        paper_leverage:val('paper_leverage'),paper_margin_rate:val('paper_margin_rate'),commission_per_lot:val('commission_per_lot') });
      await refresh();setSelected(saved.id);setAdding(false);
    } catch(e){setError(requestError(e,'Could not create MT5 algo.'));}
    finally{setBusy(false);}
  }
  function activate(algo: Mt5Algo) {
    confirm.ask({ title:`Activate ${algo.mode === 'live' ? 'live' : 'paper'} MT5 algo`,tone:algo.mode==='live'?'danger':'primary',
      description:algo.mode==='live'?'This authorizes the paired, locally enabled Windows connector to send real broker orders on future eligible signals.':'Start simulated execution on fresh broker quotes.',
      details:[{label:'Strategy',value:algo.name},{label:'Instrument',value:algo.symbol},{label:'Lots',value:algo.config.lots},{label:'Max entry risk (USD)',value:algo.config.max_loss_usd}],
      note:algo.mode==='live'?'Broker stops can slip. Activation requires a reconciled flat position and a fresh quote.':'Paper execution uses modeled fees and slippage; overnight swap is excluded.',
      requireText:algo.mode==='live'?'ENABLE MT5 LIVE':undefined,confirmLabel:'Activate algo',
      onConfirm:async()=>{await activateMt5Algo(algo.id,algo.mode==='live'?'ENABLE MT5 LIVE':'');await refresh();} });
  }
  function close(algo: Mt5Algo) {
    confirm.ask({title:'Close MT5 position',tone:'danger',description:algo.mode==='live'?'Request a close of the reconciled algo-owned broker position.':'Close the simulated position using the latest eligible market quote.',
      requireText:algo.mode==='live'?'CLOSE MT5 POSITION':undefined,confirmLabel:'Close position',
      onConfirm:async()=>{await closeMt5Algo(algo.id,algo.mode==='live'?'CLOSE MT5 POSITION':'');await refresh();}});
  }
  async function pause(algo: Mt5Algo) { setError('');try{await pauseMt5Algo(algo.id);await refresh();}catch(e){setError(requestError(e,'Pause failed.'));} }
  const numberField=(name:string,label:string,minimum='0',integer=false,initial?:number)=><label>{label}<input name={name} type="number" min={minimum} step={integer?'1':'any'} defaultValue={initial} required /></label>;
  return <div className="g-page algo-page mt5-workspace">
    <PageHero title="MT5 algo trading" subtitle="Broker-specific EMA strategies, simulated execution and explicitly authorized native live orders" actions={<>
      <div className="mode-tabs" role="tablist" aria-label="Algo asset filter"><Link role="tab" aria-selected={false} to="/algo-trade">All assets</Link><Link role="tab" aria-selected={false} to="/algo-trade?asset=btc">BTC options</Link><Link role="tab" aria-selected={false} to="/algo-trade?asset=gold">Gold options</Link><button role="tab" aria-selected="true" type="button">MT5</button></div>
      <AiAdvisorControl module="mt5_algo" getContext={() => ({
        enabled, liveEnabled, accounts: connections.length,
        strategies: algos.map(({symbol, active, mode, config, reconcile_state, error_code}) =>
          ({symbol, active, mode, config, reconcile_state, error_code})),
      })} />
      <Link className="button g-btn-glass" to="/profile?section=mt5">Manage MT5 accounts</Link>
      <button className="button g-btn-glass" type="button" title={configured.length ? "Create strategy" : "Connect an account and configure market data first"} disabled={!enabled || !configured.length} onClick={openCreate}>New MT5 algo</button>
    </>} />
    {!authorized ? <Notice kind="info">Sign in to configure private MT5 algorithms.</Notice> : enabled === false ? <Notice kind="info">MT5 connection service is disabled.</Notice> : <>
      {error && <Notice kind="error">{error}</Notice>}
      <Panel title="Execution controls" subtitle="Separate from Delta options strategies" action={<button type="button" className="secondary" onClick={()=>confirm.ask({title:"Pause all MT5 algos",tone:"warning",description:"Stops new MT5 strategy entries and cancels queued instructions. Broker-side protective stops remain in force.",confirmLabel:"Pause all",onConfirm:async()=>{await pauseAllMt5Algos();await refresh();}})}>Pause all MT5 algos</button>}>
        <StatStrip items={[{label:'Paper algos',value:algos.filter(item=>item.mode==='paper').length},{label:'Live algos',value:algos.filter(item=>item.mode==='live').length},{label:'Active',value:algos.filter(item=>item.active).length},{label:'Live permission',value:<Pill tone={liveEnabled?'gain':'neutral'}>{liveEnabled?'Server enabled':'Server disabled'}</Pill> }]} />
        {!liveEnabled && <p className="mt5-help">Live strategy drafts are available. Actual broker execution requires the server operator to enable live MT5 execution and the paired Windows connector to explicitly allow live orders.</p>}
      </Panel>
      {market && !adding && <Mt5MarketData key={market.id} current={market} accounts={accounts}
        onSelect={setMarketId} onSaved={saved => setConnections(rows => rows.map(row => row.id === saved.id ? saved : row))} />}
      {adding && <Panel title="New MT5 algo" subtitle="Single-symbol EMA crossover with mandatory stop and target">
        <form className="mt5-account-form" onSubmit={submit}>
          <div className="mt5-fields">
            <label>Strategy name<input name="name" maxLength={80} required placeholder="My EMA crossover" /></label>
            <label>Broker account<CustomSelect ariaLabel="Broker account" value={connectionId} onChange={chooseAccount} options={configured.map(item=>({value:item.id,label:`${item.broker} · ${item.server} · ${item.username_hint}`}))} /></label>
            <label>Instrument<CustomSelect ariaLabel="Instrument" value={symbol} onChange={setSymbol} options={(connection?.symbols??[]).map(value=>({value,label:value}))} /></label>
            <label>Execution mode<CustomSelect ariaLabel="MT5 execution mode" value={mode} onChange={value=>setMode(value as 'paper'|'live')} options={[{value:'paper',label:'Paper simulation'},{value:'live',label:'Live broker orders'}]} /></label>
            <label>Direction<CustomSelect ariaLabel="Trade direction" value={direction} onChange={value=>setDirection(value as 'both'|'long'|'short')} options={[{value:'both',label:'Long & short'},{value:'long',label:'Long only'},{value:'short',label:'Short only'}]} /></label>
            {numberField('fast','Fast EMA','2',true,10)}{numberField('slow','Slow EMA','3',true,30)}
            {numberField('lots','Volume (lots)','0.000001')}{numberField('stop_points','Stop loss (points)','1',true)}{numberField('target_points','Take profit (points)','1',true)}
            {numberField('max_spread_points','Max entry spread (points)')}{numberField('max_slippage_points','Max assumed slippage (points)','0',true)}
            {numberField('max_loss_usd','Max estimated entry risk (USD)','0.01')}{numberField('max_margin_usd','Max margin (USD)','0.01')}{numberField('commission_per_lot','Commission estimate (USD/lot/side)')}
            {mode==='paper'?<>{numberField('paper_balance','Virtual balance (USD)','0.01')}{numberField('paper_leverage','Assumed leverage','1')}{numberField('paper_margin_rate','Assumed margin rate','0.00001')}</>:<><input type="hidden" name="paper_balance" value="1000"/><input type="hidden" name="paper_leverage" value="1"/><input type="hidden" name="paper_margin_rate" value="1"/></>}
          </div>
          <Notice kind="info">Signals use completed candles from the selected account timeframe. Paper fills use fresh bid/ask data. Live mode uses native broker margin and profit calculations, mandatory broker-side SL/TP and one-time execution intents.</Notice>
          <div className="mt5-actions"><button className="primary" type="submit" disabled={busy || !connection?.symbols.includes(symbol)}>Save paused algo</button><button type="button" className="secondary" onClick={()=>setAdding(false)}>Cancel</button></div>
        </form>
      </Panel>}
      <Panel title="MT5 strategies" subtitle="Private to the connected account owner">
        {algos.length===0?<p>No MT5 strategies yet.{!accounts.length && ' Connect a broker account in Settings to get started.'}</p>:<div className="mt5-connection-list">{algos.map(algo=><div key={algo.id} className={`mt5-connection-choice ${selected===algo.id?'is-selected':''}`}>
          <button type="button" className="secondary" onClick={()=>setSelected(algo.id)}>{algo.name}</button><span className="mt5-account-name"><small>{algo.symbol} · {connections.find(c=>c.id===algo.connection_id)?.broker ?? 'Account'} · {algo.config.lots} lots</small></span>
          <Pill tone={algo.mode==='live'?'warn':'info'}>{algo.mode==='live'?'Live':'Paper'}</Pill><Pill tone={algo.active?'gain':'neutral'}>{algo.active?'Active':'Paused'}</Pill>
          {algo.active?<button type="button" className="secondary" onClick={()=>confirm.ask({title:"Pause MT5 strategy?",description:algo.name+" · "+algo.symbol+" · "+algo.mode,tone:"warning",confirmLabel:"Pause",onConfirm:()=>pause(algo)})}>Pause</button>:<button type="button" className="primary" disabled={algo.mode==='live'&&!liveEnabled} onClick={()=>activate(algo)}>Activate</button>}
        </div>)}</div>}
      </Panel>
      {current&&<Panel title={current.name} subtitle={`${current.mode==='paper'?'Simulated':'Broker-reconciled'} position and execution history`}>
        <StatStrip items={[{label:'Instrument',value:current.symbol},{label:'State',value:current.active?'Active':'Paused'},{label:'Latest evaluated bar',value:displayTime(current.last_bar)},{label:current.mode==='paper'?'Virtual cash':'Broker position',value:current.mode==='paper'?<Money value={Number(current.paper_cash)} masked={hidden}/>:current.reconcile_state}]} />
        {current.error_code&&<Notice kind="error">{current.error_code.replaceAll('_',' ')}. Review connection and broker position before activation.</Notice>}
        {current.mode==='live' && current.error_code==='execution_uncertain' && <button type="button" className="secondary" onClick={()=>confirm.ask({title:'Acknowledge uncertain execution',tone:'danger',description:'Verify the actual broker position and deals in the native MT5 terminal first. This acknowledges the previous uncertain execution and never retries it.',requireText:'ACKNOWLEDGE MT5 EXECUTION',confirmLabel:'Acknowledge',onConfirm:async()=>{await acknowledgeMt5Algo(current.id);await refresh();}})}>Acknowledge execution</button>}
        {current.position?<div className="mt5-account-detail"><dl className="mt5-quote-values"><div><dt>Side</dt><dd>{current.position.side}</dd></div><div><dt>Lots</dt><dd>{hidden?'••••':current.position.lots}</dd></div><div><dt>Entry</dt><dd>{hidden?'••••':current.position.entry}</dd></div><div><dt>Stop</dt><dd>{hidden?'••••':current.position.stop}</dd></div><div><dt>Target</dt><dd>{hidden?'••••':current.position.target}</dd></div></dl><button type="button" className="secondary" disabled={current.mode==='live'&&!liveEnabled} onClick={()=>close(current)}>Close position</button></div>:<p>No open position.</p>}
        <div className="mt5-table"><table><thead><tr><th scope="col">Time</th><th scope="col">Activity</th><th scope="col">Action / side</th><th scope="col">Outcome</th><th scope="col" className="num">Net P&amp;L</th></tr></thead><tbody>{events.map(e=><tr key={e.id}><td>{displayTime(e.time)}</td><td>{eventLabels[e.kind]??e.kind}</td><td>{String(e.payload.action??e.payload.side??'—')}</td><td>{String(e.payload.reason??e.payload.state??e.payload.status??'—')}</td><td className="num">{e.payload.net==null?'—':<Money value={Number(e.payload.net)} masked={hidden}/>}</td></tr>)}</tbody></table></div>
        {events.length===0&&<p>No executions yet.</p>}
      </Panel>}
    </>}
    {confirm.dialog}
  </div>;
}
