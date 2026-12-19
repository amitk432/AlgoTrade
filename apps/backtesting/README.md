# Backtesting & Research App (`apps/backtesting`)

Dedicated **Backtesting & Research** studio running on **HP Server (`https://backtest.amitkumartech.in`)**.

## Modules Included
1. **Backtest** — BTC Options straddle replay, Gold Options & Futures, XM / MT5 candle replay
2. **Delta Neutral** (`/delta-neutral`) — Research & historical replay
3. **MT5** (`/algo-trade?asset=mt5`) — MT5 broker connections & strategies
4. **System** (`/profile`, `/system-health`)
5. **AI** (NVIDIA NIM key/model & insights modal)

## Live-Trading Isolation
- Live Delta Exchange execution workers (`protection`, `realtime-worker`, `portfolio-scheduler`) are excluded so HP never places live Delta orders or competes for authenticated API rate limits.
