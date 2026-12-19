# Algo Trading App (`apps/algo-trading`)

Lean, dedicated live/paper **Algo Trading** service running on **Oracle Cloud (OCI, `https://algotradedelta.duckdns.org`)**.

## Modules Included
1. **Terminal** (`/`) — Live account & market overview
2. **Algos** (`/algo-trade?asset=btc`, `/algo-trade?asset=gold`) — BTC & Gold (XAUT) straddles
3. **Portfolio** (`/portfolio`, `/portfolio/active`, `/portfolio/history`)
4. **Risk** (`/risk`)
5. **System** (`/profile`, `/system-health`)
6. **AI** (NVIDIA NIM key/model & insights modal)

## Performance Optimizations
- Zero DuckDB, Celery, Redis, XlsxWriter, MT5, or Backtesting code packaged in the backend container.
- No Celery `worker`, `redis`, or 4.1 GB `options-data` volumes running on the 1 GB OCI VM.
- Dedicated `realtime-worker` (`algo_loop`), `protection` (`protection_loop`), and `portfolio-scheduler` (`portfolio_loop`) with real-time Delta WebSocket L2 streaming.
