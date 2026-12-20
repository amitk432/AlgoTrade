# MT5 multi-broker and algo trading implementation

Date: 2026-12-18. This extension adds connected broker market data and MT5 paper/live algorithmic execution capability to the previously deployed offline backtesting module. The user requested XM, Exness, IC Markets, Pepperstone and custom brokers, including both paper and live execution implementation. Actual live order authorization remains disabled by default pending native demo validation. No real order was submitted on either server during development or deployment.

## Implemented

- Warm Glass broker account cards in Algo Settings with broker, exact server, MT5 login and password. Symbol selection, timeframe and history belong to Algos → MT5. Server suggestions derive from user-configured servers. User credentials encrypted at rest via the existing vault. Pairing tokens are shown once, hashed in the DB, restricted to one connection and revocable. Native connector configuration is downloadable without the account password.
- Native Windows connector `tools/mt5_agent/live_sync.py` retrieves active per-account credentials over HTTPS, initializes the official terminal with exact identity verification, retrieves actual bid/ask observations, and incrementally fetches closed historical bars with bounded overlap. Multiple accounts and both servers may be configured within one sequential connector process. No simulated prices are represented as actual broker quotes.
- PostgreSQL migration 033: `mt5_connections`, `mt5_market_bars`, `mt5_algos`, `mt5_intents`, `mt5_algo_events`. Composite bar key prevents duplicate storage; subsequent overlapping data corrects the row. Market snapshots publish immutable validated Parquet in the managed live catalog independently from user-owned offline imports, with read-only research-worker access.
- `/algo-trade?asset=mt5` has integrated Warm Glass navigation, broker/instrument selection, EMA strategy, paper/live modes, mandatory SL/TP and explicit volume/cost/risk/margin settings, execution status, history, per-algo pause/close, MT5 pause-all and acknowledgement of uncertain execution. Paper trading uses completed bars and observed bid/ask with simulated fees/slippage. Overnight swap is excluded from paper algo results.
- Native `live_execution.py`: server-issued expiring intent/atomic claim, local live opt-in, explicit typed activation, actual account/server verification, requires hedging account mode, exact magic/ticket ownership and no competing symbol positions/orders, fresh quote, lots and stop/tick constraints, current broker profit/margin/order check and FOK. Ambiguous responses are never automatically retried. Broker-side SL/TP attached to the request. Actual fills and broker stop behavior are unverified until native demo tests.
- Theme consistency uses existing Warm Glass tokens, Panel, Pill, StatStrip, CustomSelect, Money, ConfirmDialog and existing balance masking. Existing BTC/Gold algo and backtest routes and Delta execution/protection engines are preserved.

## Verification

| Check | Result |
|---|---|
| Disposable PostgreSQL `alembic upgrade head`, downgrade to 030, upgrade head | Passed; 033 head verified both times |
| Disposable PostgreSQL backend suite | 211 tests passed when run |
| Latest local backend suite | 214 passed, 2 PostgreSQL-specific skips |
| Focused MT5 tests | 15 passed (offline + broker connection, incremental ingest, paper signal/exit, one-time live claims, mock order safety) |
| Frontend tests / TypeScript / Vite | 13 passed; production build successful |
| New connection browser test | Passed: broker selection, account save, pairing, mock real protocol report, stored candles, snapshot, paper algo draft, 360px |
| Existing MT5 browser test | Passed |
| Trading/browser regression | All 15 passed, including BTC/Gold, portfolio, protection, settings, MT5 historical and connection/algo workspace |
| Ruff and diff check | Passed |

Paper independent result: long entry 100.03, target close at observed bid 101.00 less slippage 0.01, 0.10 lots × contract 100, gross 9.60, round-trip commission 0.40, net 9.20. Native mock checks demonstrate rejected wrong identity, denied excess estimated loss, required FOK and attached protective stops, foreign-position rejection, and a single ambiguous order submission without retry. These tests are synthetic, not broker profit guarantees.

## Deployment and actual live data readiness

See [multi-broker runbook](MULTI_BROKER_LIVE_RUNBOOK.md). The HP native Windows filesystem was reachable from WSL, but there was no WSL interoperability handler or native Python / MT5 executable found in standard paths. Therefore actual broker live data cannot be collected until the native terminal and connector are installed, configured with the selected account, paired and started. The app never asks users to share passwords in chat. The server deployment does not install Windows software or enable actual broker orders.

The update uses a new versioned build `mt5-20261218-brokers` and additive schema 033, with the previous deployment's images preserved. Before deployment each existing local PostgreSQL database is backed up and its archive verified. The HP uses its dedicated MT5 research worker, Oracle uses its existing isolated single research process and retains a 25k snapshot/run cap. Live execution is disabled on both at rollout. Actual Windows demo verification and real broker data remain outstanding.

### HP release acceptance

- Actual local PostgreSQL target `postgres/algotrade`; pre-migration backup verified by `pg_restore -l` (152,777,922 bytes). Alembic 032 → 033 applied successfully.
- API, existing research worker, new-version dedicated MT5 worker and frontend recreated. Existing realtime, protection and portfolio scheduler kept their pre-deployment uptime and remained healthy. Database and Redis were not restarted.
- Operator-scoped smoke verified `GET /api/mt5/connections/status` enabled, `GET /api/mt5/algos/status` enabled with real execution disabled, empty private connection and strategy lists, existing synthetic backtest dataset, and separate connector token enforcement. Both new frontend bundles returned HTTP 200 from HP's public site.
- Native connector files staged to `C:\DeltaResearch\mt5-agent\20261218-brokers`. Installation and execution on the Windows desktop remain required because WSL SSH has no Windows interop handler.

### Oracle release acceptance

- Pre-migration backup retained at `/home/ubuntu/mt5-releases/20261218-brokers/backups/pre-033-20261218T095232Z.dump` (151,514,106 bytes). Database reports Alembic 033.
- Authenticated remote smoke confirmed connection service enabled, strategy service enabled, native live execution disabled, zero private connections and strategies, one synthetic backtest dataset and separate connector authentication.
- The subsequent Delta Neutral release retains the MT5 backend implementation and the existing MT5 research worker. Both new release hosts report healthy backend, realtime worker, and protection services. Delta Neutral and MT5 endpoint checks passed after rollout.
- Windows-native MetaTrader terminal connection and real broker data still require local installation and pairing.
