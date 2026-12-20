import { Link } from 'react-router-dom';
import { useEffect, useState, type FormEvent } from 'react';
import '../../design/pages/mt5.css';
import { Panel, Pill, StatStrip, type Tone } from '../../design/Glass';
import { Notice } from '../ui/Workspace';
import { CustomSelect } from '../ui/CustomSelect';
import { Icon } from '../ui/Icon';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { downloadFile } from '../../utils/csv';
import {
  createMt5Connection, disconnectMt5Connection, getMt5Connections,
  getMt5ConnectionStatus, pairMt5Connection,
  type Mt5Connection, type Mt5ConnectionState,
} from '../../api/mt5ConnectionApi';

const brokers = ['XM', 'Exness', 'IC Markets', 'Pepperstone', 'Other broker'];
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

export default function Mt5Connections() {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [connections, setConnections] = useState<Mt5Connection[]>([]);
  const [selected, setSelected] = useState('');
  const [adding, setAdding] = useState(false);
  const [broker, setBroker] = useState('XM');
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
      });
      form.reset();
      await refresh();
      setSelected(connection.id);
      setAdding(false);
      setNotice('Login saved. Pair your Windows connector and choose instruments in MT5 algo trading.');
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

  if (available === false) return (
    <Panel title="MT5 account connections" subtitle="Multi-broker market data">
      <Notice kind="info">Account connections are disabled on this server. Enable the connection service and pair a Windows connector to collect live market data.</Notice>
    </Panel>
  );
  return (
    <div id="mt5-connections" className="mt5-connections">
      <Panel title="MT5 accounts" subtitle={adding
        ? "Enter the login details from your broker."
        : connections.length ? "Manage broker logins and Windows connectors." : "Connect your broker, then pair the Windows connector."}
        action={!adding && available && (
          <button type="button" className="primary" onClick={() => { setAdding(true); setNotice(''); setError(''); setPairing(null); }} disabled={busy}>
            <Icon name="plus" width="15" height="15" /> Connect an account
          </button>
        )}>
        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="info">{notice}</Notice>}
        {available === null && <p role="status">Checking connector service…</p>}
        {adding && (
          <form className="mt5-account-form" onSubmit={addAccount}>
            <div className="mt5-fields">
              <label>Broker<CustomSelect ariaLabel="Broker" value={broker} onChange={setBroker} options={brokers.map(value => ({ value, label: value }))} /></label>
              {broker === 'Other broker' && <label>Broker name<input name="custom_broker" maxLength={80} required placeholder="Broker name" /></label>}
              <label>MT5 server<input name="server" list="mt5-servers" maxLength={128} placeholder="Exact server from MT5 login" required /></label>
              <datalist id="mt5-servers">{Array.from(new Set(connections.filter(c => c.broker === broker).map(c => c.server))).map(server => <option key={server} value={server} />)}</datalist>
              <label>MT5 account number<input name="username" inputMode="numeric" pattern="[0-9]+" maxLength={19} autoComplete="off" placeholder="Numeric login" required /></label>
              <label>MT5 password<input name="password" type="password" autoComplete="new-password" maxLength={256} required /></label>
            </div>
            <p className="mt5-help">Login details are encrypted. Use an investor password for read-only access.</p>
            <div className="mt5-actions">
              <button className="secondary" type="button" disabled={busy} onClick={() => { setAdding(false); setError(''); }}>Cancel</button>
              <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save connection'}</button>
            </div>
          </form>
        )}
        {!adding && connections.length > 0 && (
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
        {!adding && current && (
          <div className="mt5-account-detail">
            <StatStrip items={[
              { label: 'Server', value: current.server }, { label: 'Connector', value: current.paired ? 'Paired' : 'Unpaired' },
              { label: 'Last connector activity', value: formatTime(current.last_seen) },
            ]} />
            {current.error_code && <Notice kind="error">{errors[current.error_code] ?? 'Connector requires attention.'}</Notice>}
            <div className="mt5-actions">
              {current.credential_configured && <button className="secondary" type="button" disabled={busy} onClick={() => current.paired ? confirm.ask({ title:'Rotate connector token',description:'The previous connector token will stop working.',tone:'warning',confirmLabel:'Rotate token',onConfirm:()=>pairAccount(current) }) : void pairAccount(current)}>{current.paired ? 'Rotate connector token' : 'Pair Windows connector'}</button>}
              {current.credential_configured && <Link className="button secondary" to={`/algo-trade?asset=mt5&account=${current.id}`}>MT5 market data</Link>}
              {current.credential_configured && <button className="secondary" type="button" disabled={busy} onClick={() => confirm.ask({title:'Disconnect MT5 account',description:'Revoke the saved credentials and connector token. Stored market data will be retained.',tone:'warning',confirmLabel:'Disconnect',onConfirm:()=>disconnect(current)})}>Disconnect</button>}
            </div>
            {pairing?.id === current.id && <div className="mt5-pairing" role="status">
              <strong>Connector pairing token</strong>
              <p>Download the config to the Windows connector folder. Set terminal_path to the broker terminal64.exe, run Setup-MT5Connector.ps1, then Start-MT5Connector.ps1 in Windows PowerShell. Select instruments on Algos → MT5 after the connector reports Connected. Keep the token private.</p>
              <code className="mt5-token">{pairing.token}</code>
              <div className="mt5-actions"><button className="secondary" type="button" onClick={async () => { try { await navigator.clipboard.writeText(pairing.token); setNotice('Connector token copied.'); } catch { setError('Copy the displayed token manually.'); } }}>Copy token</button><button className="secondary" type="button" onClick={() => downloadFile(new Blob([JSON.stringify([{url:window.location.origin,token:pairing.token,terminal_path:'',allow_live_orders:false}],null,2)],{type:'application/json'}),'agent.config.json')}>Download connector config</button><button className="secondary" type="button" onClick={() => setPairing(null)}>Done</button></div>
            </div>}
          </div>
        )}
      </Panel>
      {confirm.dialog}
    </div>
  );
}
