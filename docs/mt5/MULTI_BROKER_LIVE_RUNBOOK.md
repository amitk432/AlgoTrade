# MT5 broker connections, live data and algo execution

## Application workflow

The Backtesting tab now has MT5 account connections for XM, Exness, IC Markets, Pepperstone and custom brokers. Enter the exact server as specified in the broker's MetaTrader terminal login dialog, the numeric MT5 account username, password, exact Market Watch symbol names (including suffixes if applicable), candle timeframe and initial history window. Previously configured servers are available as suggestions. Broker server names are account-specific; the application does not invent or guess a working server name.

Account credentials are encrypted with the existing user vault. The browser receives only a masked username and connection status after save. Pair each account with a trusted Windows connector using its one-time displayed pairing token or the connector configuration download. The token is scoped to a single connection, stored as a hash, and revoked by disconnect or rotation. The connector uses HTTPS for remote servers, keeps the decrypted MT5 password only in process memory, and transmits no account password in its market reports. Keep downloaded pairing configuration private.

## HP native Windows setup

The HP WSL deployment is reachable over Tailscale. The native Windows filesystem is mounted but the SSH session has no WSL interop handler; no installed Windows Python or MT5 terminal executable was found in standard installation locations. Install a Windows x64 Python 3.12 interpreter and the intended broker's official MT5 terminal from the broker's website using the native Windows desktop. This is a Windows application requirement; the Linux backend has no terminal dependency. Prefer a dedicated terminal for the connector and separate terminals per account/broker where practical. The native terminal may launch or switch accounts during the connector cycle. Avoid sharing that terminal with other active algo processes.

The connector scripts are in `tools/mt5_agent/`. Run `Setup-MT5Connector.ps1` from a native Windows PowerShell session. In the app, save the account and select Pair Windows connector, then download `agent.config.json` into the connector folder. Set each `terminal_path` to the actual native executable and keep `allow_live_orders` false while verifying quotes. For multiple accounts or servers, combine the downloaded JSON array entries in a single local configuration file. Launch `Start-MT5Connector.ps1` while Windows is signed in. The agent polls configured accounts serially every 15 seconds and validates the terminal-reported login and server. One agent can connect to HP and Oracle deployments via separate pairing tokens. The connector authenticates using each connection's dedicated token; credentials must never be pasted into chat.

Example configuration structure, without real secrets:

```json
[
  {
    "url": "https://delta.amitkumartech.in",
    "token": "mt5_REPLACE_WITH_PAIRING_TOKEN",
    "terminal_path": "C:/Program Files/MetaTrader 5/terminal64.exe",
    "allow_live_orders": false
  }
]
```

The native package uses the official MetaQuotes [initialize interface](https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py), [quote reading](https://www.mql5.com/en/docs/python_metatrader5/mt5symbolinfotick_py) and [bar retrieval](https://www.mql5.com/en/book/advanced/python/python_copyrates). Real broker access requires a paired running agent, valid credentials and an accessible native terminal. A market being closed can produce stale quotes or intervals with no bars; the UI shows the actual quote timestamp and last known data rather than labeling all quotes fresh.

## Incremental storage

Migration `033` adds owner-scoped `mt5_connections`, `mt5_market_bars`, `mt5_algos`, `mt5_intents` and `mt5_algo_events`. Each batch validates instrument identity, timeframe, finite OHLC/volumes and closed timestamps. Bars are upserted by connection, symbol, timeframe and open UTC epoch. The connector overlaps the final two bars to reconcile corrections; repeated uploads do not duplicate stored rows. History cursor advances per successful interval, including empty intervals; failed fetches retry without advancing. This retains observed broker candles without fabricating missing data. Quote records retain exact observed bid, ask and tick timestamp. The dashboard displays coverage and actual freshness.

Select **Create backtest snapshot** to publish a bounded immutable Parquet dataset from stored candles using the existing historical replay engine. The managed catalog is separate (`MT5_LIVE_DATA_DIR`) from the existing imported offline catalog; only the API writes snapshots and research workers read them. Current contract spec accompanies each snapshot. Full tick history, contract-spec history, and verified session-calendar reconstruction remain out of scope. Continuous history grows in PostgreSQL; monitor data retention and disk usage. The initial history request is bounded to 90 days and five symbols per account, 2,000 bars per report. Oracle's research job cap remains 25,000 bars; HP's remains 100,000.

## Paper and live MT5 algo workspace

Navigate to `/algo-trade?asset=mt5`. Select the connected account, exact symbol, paper/live mode, EMA periods, direction, lots, stop/target, spread and slippage bounds, estimated loss and margin limits, and explicit commission. Paper balances and leverage/margin assumptions are virtual. EMA signals use closed, contiguous warmup bars and a new eligible crossover with a fresh quote. Activation begins after the last observed closed candle, so old history does not trigger an immediate order. Paper positions mark entry and exit using the observed executable bid/ask plus adverse modeled slippage, deduct explicit per-side commission, apply protective SL/TP on subsequent observed quotes, and close on an opposite crossover. Paper results omit overnight swap and do not imply broker execution parity. Paper pause prevents entries; simulated protective evaluation continues while quotes arrive.

Live strategies can be configured as paused drafts. Live order functionality is implemented but must stay disabled until the operator verifies the actual Windows demo terminal and broker contract. `MT5_LIVE_EXECUTION_ENABLED=false` is the default; after the demo validation, enabling actual live order execution requires a server operator setting, a connector profile with `allow_live_orders:true`, a fresh reconciled flat position, and the owner's typed `ENABLE MT5 LIVE` confirmation. A server-issued intent expires after 30 seconds and may be claimed only once. The native agent verifies the account identity, exact instrument, fresh quote, hedging account mode (netting accounts can merge manual and automated trades), no foreign positions/pending orders, lot min/step/max, spread, broker tick size/stops, estimated USD P&L and margin/free margin, FOK support and official order check before submission. Broker-side SL/TP are included. An ambiguous response pauses execution and requires reconciliation and explicit acknowledgement; the connector never retries an ambiguous order. A live close request targets only the reconciled matching magic and position ticket/volume with typed `CLOSE MT5 POSITION` confirmation. Pausing prevents queued entry actions; already claimed in-flight orders may complete. Existing broker protection remains with the broker. Market orders, currency conversion, stops and margin estimates cannot guarantee bounded realized loss, particularly during price gaps. See the official [broker order check](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercheck_py), [margin calculation](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcmargin_py) and [order submission](https://www.mql5.com/en/docs/python_metatrader5/mt5ordersend_py) contracts.

The MT5 Pause all action is separate from the existing Delta emergency stop. Never assume the Delta stop controls MT5 orders. The actual live feature has automated mock coverage; an actual demo-broker smoke and end-to-end reconciliation remain release gates. No live orders were submitted during development or deployment.

## Deployment and rollback

Enable connections with `MT5_ENABLED=true` and `MT5_CONNECTIONS_ENABLED=true`. Apply Alembic 033 before enabling. The HP and OCI MT5 Compose overlays mount the managed catalog writable in the API and read-only by the research worker. Create the managed catalog directory with access for the API's existing non-root service user. Keep `MT5_LIVE_EXECUTION_ENABLED=false` while testing connections and paper strategies. Rollback is a feature disable with the new schema retained, stopping native agents and pausing MT5 algos while preserving stored data and original offline datasets. If reverting images, use the immediately preceding MT5-aware images, retaining the private-run filters. Perform a database backup before any schema downgrade; the downgrade drops all newly added connection/market/algo tables.
