import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Panel, Pill } from '../../design/Glass';
import { Notice, requestError } from '../ui/Workspace';
import { CustomSelect } from '../ui/CustomSelect';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { getMt5Coverage, saveMt5MarketSettings, type Mt5Connection } from '../../api/mt5ConnectionApi';

const timeframes = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const formatTime = (seconds: number) => new Date(seconds * 1000).toLocaleString();

export default function Mt5MarketData({ current, accounts, onSelect, onSaved }: {
  current: Mt5Connection;
  accounts: Mt5Connection[];
  onSelect: (id: string) => void;
  onSaved: (account: Mt5Connection) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [timeframe, setTimeframe] = useState(current.timeframe);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = useConfirmDialog();
  const configured = current.symbols.length > 0;
  const { data: coverage = [], isError } = useQuery({
    queryKey: ['mt5-coverage', current.id, current.timeframe, current.symbols],
    queryFn: () => getMt5Coverage(current.id),
    enabled: configured,
    refetchInterval: 15000,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const symbols = String(form.get('symbols')).split(',').map(s => s.trim()).filter(Boolean);
    const history_days = Number(form.get('history_days'));
    if (!symbols.length || symbols.length > 5 || new Set(symbols).size !== symbols.length) {
      setError('Choose one to five distinct symbols from Market Watch.');
      return;
    }
    async function save() {
      setBusy(true);
      setError('');
      try {
        onSaved(await saveMt5MarketSettings(current.id, { symbols, timeframe, history_days }));
        setEditing(false);
      } catch (e) {
        setError(requestError(e, 'Check the exact symbols and try again.'));
      } finally { setBusy(false); }
    }
    if (!configured) return void save();
    confirm.ask({
      title: 'Change market data?',
      description: 'The next connector sync will use these settings. Previously stored candles are retained.',
      details: [
        { label: 'Account', value: current.broker + ' · ' + current.username_hint },
        { label: 'Instruments', value: symbols.join(', ') },
        { label: 'History', value: timeframe + ' · ' + history_days + ' days' },
      ],
      confirmLabel: 'Update market data', tone: 'warning', onConfirm: save,
    });
  }

  return (
    <Panel title="MT5 market data"
      subtitle={current.broker + ' · ' + current.server + ' · ' + current.username_hint}
      action={<div className="mt5-actions">
        {accounts.length > 1 && <CustomSelect ariaLabel="Market data account" value={current.id}
          disabled={editing} onChange={onSelect} options={accounts.map(a => ({
            value: a.id, label: [a.broker, a.server, a.username_hint].join(' · '),
          }))} />}
        {!editing && <button className={configured ? 'secondary' : 'primary'} type="button"
          onClick={() => { setEditing(true); setTimeframe(current.timeframe); }}>
          {configured ? 'Edit market data' : 'Configure market data'}
        </button>}
      </div>}>
      {editing ? (
        <form className="mt5-account-form" onSubmit={submit}>
          <div className="mt5-fields">
            <label>Exact symbols<input name="symbols" placeholder="XAUUSD, EURUSD" required maxLength={180} defaultValue={current.symbols.join(', ')} /></label>
            <label>Candle timeframe<CustomSelect ariaLabel="Candle timeframe" value={timeframe} onChange={setTimeframe}
              options={timeframes.map(value => ({ value, label: value }))} /></label>
            <label>Initial history (days)<input name="history_days" type="number" min={1} max={90} required defaultValue={current.history_days} /></label>
          </div>
          <p className="mt5-help">Enter up to five exact names from MT5 Market Watch, separated by commas.</p>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="mt5-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save market data'}</button>
          </div>
        </form>
      ) : !configured && <p className="mt5-help">Choose instruments and a candle interval before creating a strategy.</p>}
      {isError && <Notice kind="error">Stored candle counts unavailable.</Notice>}
      {configured && !editing && (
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
            </section>;
          })}
        </div>
      )}
      {confirm.dialog}
    </Panel>
  );
}
