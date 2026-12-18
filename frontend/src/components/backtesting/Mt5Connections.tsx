import { useEffect, useState, type FormEvent } from 'react';
import { Panel, Pill, StatStrip, type Tone } from '../../design/Glass';
import { Notice } from '../ui/Workspace';
import { CustomSelect } from '../ui/CustomSelect';
import { Icon } from '../ui/Icon';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { downloadFile } from '../../utils/csv';
import {
  createMt5Connection, createMt5Snapshot, disconnectMt5Connection, getMt5Connections,
  getMt5ConnectionStatus, getMt5Coverage, pairMt5Connection,
  type Mt5Connection, type Mt5Coverage, type Mt5ConnectionState,
} from '../../api/mt5ConnectionApi';

const brokers = ['XM', 'Exness', 'IC Markets', 'Pepperstone', 'Other broker'];
const timeframes = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const states: Record<Mt5ConnectionState, { label: string; tone: Tone }> = {
  awaiting_connector: { label: 'Awaiting connector', tone: 'warn' },
  connected: { label: 'Connected', tone: 'gain' },
  offline: { label: 'Connector offline', tone: 'warn' },
  error: { label: 'Connection error', tone: 'loss' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
};
const errors: Record<string, string> = {
  terminal_unavailable: 'Check the MT5 terminal path, exact server and account credentials.',
  identity_mismatch: 'The terminal reported a different account or server.',
  symbol_unavailable: 'Verify the exact instrument name in the terminal’s Market Watch.',
  history_unavailable: 'The terminal did not supply requested history. The connector will retry.',
  connector_error: 'Check the native Windows connector.',
};
const formatTime = (value: number | null | undefined) => value ? new Date(value * 1000).toLocaleString() : '—';
function message(error: unknown) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : 'The MT5 connection request failed. Try again.';
}

export default function Mt5Connections({ onSnapshot }: { onSnapshot: (id: string) => Promise<void> }) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [connections, setConnections] = useState<Mt5Connection[]>([]);
  const [selected, setSelected] = useState('');
  const [coverage, setCoverage] = useState<Mt5Coverage[]>([]);
  const [adding, setAdding] = useState(false);
  const [broker, setBroker] = useState('XM');
  const [timeframe, setTimeframe] = useState('M15');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pairing, setPairing] = useState<{ id: string; token: string } | null>(null);
  const current = connections.find(connection => connection.id === selected);
  const confirm = useConfirmDialog();

  async function refresh() {
    const data = await getMt5Connections();
    setConnections(data);
    setSelected(previous => data.some(row => row.id === previous) ? previous : data[0]?.id ?? '');
  }

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const status = await getMt5ConnectionStatus();
        if (!active) return;
        setAvailable(status.enabled);
        if (!status.enabled) return;
        const rows = await getMt5Connections();
        if (!active) return;
        setConnections(rows);
        setSelected(previous => rows.some(row => row.id === previous) ? previous : rows[0]?.id ?? '');
      } catch (e) {
        if (active) setError(message(e));
      }
      if (active) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    setCoverage([]);
    if (!selected) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await getMt5Coverage(selected);
        if (active) setCoverage(data);
      } catch (e) { if (active) setError(message(e)); }
      if (active) timer = setTimeout(poll, 15000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [selected]);

  async function addAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const val = (name: string) => String(data.get(name) ?? '').trim();
    setBusy(true); setError(''); setNotice('');
    try {
      const connection = await createMt5Connection({
        broker: broker === 'Other broker' ? val('custom_broker') : broker,
        server: val('server'), username: val('username'), password: String(data.get('password') ?? ''),
        symbols: val('symbols').split(',').map(s => s.trim()).filter(Boolean), timeframe,
        history_days: Number(val('history_days')),
      });
      form.reset();
      await refresh();
      setSelected(connection.id);
      setAdding(false);
      setNotice('Account saved securely. Pair a native Windows connector to start receiving market data.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }

  async function pairAccount(connection: Mt5Connection) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await pairMt5Connection(connection.id);
      setPairing({ id: connection.id, token: result.token });
      await refresh();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }

  async function disconnect(connection: Mt5Connection) {
    setBusy(true); setError(''); setNotice('');
    try {
      await disconnectMt5Connection(connection.id);
      setPairing(null);
      await refresh();
      setNotice('Account disconnected. Historical market data has been retained.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }

  async function publish(connection: Mt5Connection, symbol: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await createMt5Snapshot(connection.id, symbol);
      await onSnapshot(result.dataset_id);
      setNotice(`${symbol} · ${connection.timeframe} research snapshot created from stored broker candles.`);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }

  if (available === false) return (
    <Panel title="MT5 account connections" subtitle="Multi-broker market data">
      <Notice kind="info">Account connections are disabled on this server. Enable the connection service and pair a Windows connector to collect live market data.</Notice>
    </Panel>
  );
  return (
    <div id="mt5-connections" className="mt5-connections">
      <Panel title="MT5 account connections" subtitle="Connect broker accounts and collect live quotes and closed candles" action={
        <button type="button" className="secondary" onClick={() => setAdding(value => !value)} disabled={available !== true || busy}>
          <Icon name="plus" width="15" height="15" /> {adding ? 'Close form' : 'Add account'}
        </button>
      }>
        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="info">{notice}</Notice>}
        {available === null && <p role="status">Checking connector service…</p>}
        {available && connections.length === 0 && !adding && (
          <div className="mt5-empty"><p>No MT5 accounts connected yet.</p><button type="button" className="primary" onClick={() => setAdding(true)}>Connect an account</button></div>
        )}
        {adding && (
          <form className="mt5-account-form" onSubmit={addAccount}>
            <div className="mt5-fields">
              <label>Broker<CustomSelect ariaLabel="Broker" value={broker} onChange={setBroker} options={brokers.map(value => ({ value, label: value }))} /></label>
              {broker === 'Other broker' && <label>Broker name<input name="custom_broker" maxLength={80} required placeholder="Broker name" /></label>}
              <label>MT5 server<input name="server" list="mt5-servers" maxLength={128} placeholder="Exact server from MT5 login" required /></label>
              <datalist id="mt5-servers">{Array.from(new Set(connections.filter(c => c.broker === broker).map(c => c.server))).map(server => <option key={server} value={server} />)}</datalist>
              <label>MT5 username<input name="username" inputMode="numeric" pattern="[0-9]+" maxLength={19} autoComplete="off" placeholder="Account number" required /></label>
              <label>MT5 password<input name="password" type="password" autoComplete="new-password" maxLength={256} required /></label>
              <label>Exact symbols<input name="symbols" placeholder="XAUUSD, EURUSD" required maxLength={180} /></label>
              <label>Candle timeframe<CustomSelect ariaLabel="Candle timeframe" value={timeframe} onChange={setTimeframe} options={timeframes.map(value => ({ value, label: value }))} /></label>
              <label>Initial history (days)<input name="history_days" type="number" min={1} max={90} defaultValue={7} required /></label>
            </div>
            <p className="mt5-help">Use the broker server and symbol names shown in MT5. An investor/read-only password is suitable for market-data access. Credentials are encrypted in storage.</p>
            <div className="mt5-actions">
              <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save connection'}</button>
              <button className="secondary" type="button" onClick={() => setAdding(false)}>Cancel</button>
            </div>
          </form>
        )}
        {connections.length > 0 && (
          <div className="mt5-connection-list">
            {connections.map(connection => (
              <button key={connection.id} className={`mt5-connection-choice ${selected === connection.id ? 'is-selected' : ''}`} type="button" aria-pressed={selected === connection.id} onClick={() => { setSelected(connection.id); setPairing(null); }}>
                <span className="g-chip-icon"><Icon name="activity" width="17" height="17" /></span>
                <span className="mt5-account-name"><strong>{connection.broker}</strong><small>{connection.server} · {connection.username_hint}</small></span>
                <Pill tone={states[connection.status].tone}>{states[connection.status].label}</Pill>
              </button>
            ))}
          </div>
        )}
        {current && (
          <div className="mt5-account-detail">
            <StatStrip items={[
              { label: 'Server', value: current.server }, { label: 'Candle interval', value: current.timeframe },
              { label: 'Last connector activity', value: formatTime(current.last_seen) },
            ]} />
            {current.error_code && <Notice kind="error">{errors[current.error_code] ?? 'Connector requires attention.'}</Notice>}
            <div className="mt5-actions">
              {current.credential_configured && <button className="secondary" type="button" disabled={busy} onClick={() => current.paired ? confirm.ask({ title:'Rotate connector token',description:'The previous connector token will stop working.',tone:'warning',confirmLabel:'Rotate token',onConfirm:()=>pairAccount(current) }) : void pairAccount(current)}>{current.paired ? 'Rotate connector token' : 'Pair Windows connector'}</button>}
              {current.credential_configured && <button className="secondary" type="button" disabled={busy} onClick={() => confirm.ask({title:'Disconnect MT5 account',description:'Revoke the saved credentials and connector token. Stored market data will be retained.',tone:'warning',confirmLabel:'Disconnect',onConfirm:()=>disconnect(current)})}>Disconnect</button>}
            </div>
            {pairing?.id === current.id && <div className="mt5-pairing" role="status">
              <strong>Connector pairing token</strong>
              <p>Copy this token to your Windows connector configuration. It is shown once and can access this account only.</p>
              <code className="mt5-token">{pairing.token}</code>
              <div className="mt5-actions"><button className="secondary" type="button" onClick={async () => { try { await navigator.clipboard.writeText(pairing.token); setNotice('Connector token copied.'); } catch { setError('Copy the displayed token manually.'); } }}>Copy token</button><button className="secondary" type="button" onClick={() => downloadFile(new Blob([JSON.stringify([{url:window.location.origin,token:pairing.token,terminal_path:'',allow_live_orders:false}],null,2)],{type:'application/json'}),'agent.config.json')}>Download connector config</button><button className="secondary" type="button" onClick={() => setPairing(null)}>Done</button></div>
            </div>}
          </div>
        )}
      </Panel>
      {current && <Panel title="Live market data" subtitle={`${current.broker} · ${current.server} · broker-observed quotes and stored closed candles`}>
        <div className="mt5-instrument-grid">
          {current.symbols.map(symbol => {
            const market = current.market[symbol];
            const bars = coverage.find(item => item.symbol === symbol);
            const quote = market?.quote;
            const fresh = current.status === 'connected' && quote && Date.now() - quote.time_msc < 60000;
            const digits = Math.min(market?.spec.digits ?? 2, 10);
            return <section className="mt5-instrument" key={symbol}>
              <div className="mt5-instrument-head"><strong>{symbol}</strong><Pill tone={fresh ? 'gain' : 'neutral'}>{fresh ? 'Live quote' : quote ? 'Last quote' : 'Awaiting quote'}</Pill></div>
              <dl className="mt5-quote-values"><div><dt>Bid</dt><dd>{quote ? quote.bid.toFixed(digits) : '—'}</dd></div><div><dt>Ask</dt><dd>{quote ? quote.ask.toFixed(digits) : '—'}</dd></div><div><dt>Spread</dt><dd>{quote && market?.spec.point ? ((quote.ask - quote.bid) / market.spec.point).toFixed(1) + ' pts' : '—'}</dd></div></dl>
              <small>Quote time {quote ? new Date(quote.time_msc).toLocaleString() : '—'}</small>
              <p>{bars ? `${bars.count.toLocaleString()} stored ${current.timeframe} bars` : 'No closed candles stored yet'}</p>
              {bars && <small>{formatTime(bars.first)} → {formatTime(bars.last)}</small>}
              {market?.history_error && <p className="mt5-help">History request unavailable. Retrying.</p>}
              <button type="button" className="secondary" disabled={busy || !bars?.count || !market?.spec} onClick={() => void publish(current, symbol)}>Create backtest snapshot</button>
            </section>;
          })}
        </div>
      </Panel>}
      {confirm.dialog}
    </div>
  );
}
