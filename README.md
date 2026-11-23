# Delta Research Terminal & Algorithmic Trading Platform

A high-performance algorithmic trading research terminal and paper-trading platform engineered for **Delta Exchange India**. The platform combines real-time market data streaming, options mark-price historical analytics, algorithmic backtesting (including BTC ATM short straddles), and atomic paper execution with a modern React trading workspace.

---

## Architecture Overview

```
                                  ┌────────────────────────┐
                                  │   Public Web Traffic   │
                                  └───────────┬────────────┘
                                              │
                      ┌───────────────────────┴───────────────────────┐
                      │                                               │
               rewrites: /api/(.*)                               rewrites: /(.*)
               /docs, /openapi.json                                   │
                      │                                               │
                      ▼                                               ▼
         ┌─────────────────────────┐                     ┌─────────────────────────┐
         │     Backend Service     │◄───── bindings ─────│    Frontend Service     │
         │      (FastAPI ASGI)     │   BACKEND_URL       │      (Vite + React)     │
         └────────────┬────────────┘                     └─────────────────────────┘
                      │
         ┌────────────┼────────────────────────┐
         │            │                        │
         ▼            ▼                        ▼
  ┌────────────┐┌───────────┐       ┌────────────────────────┐
  │ PostgreSQL ││   Redis   │       │     Delta Exchange     │
  │ (Database) ││  (Broker) │       │ (REST API & WebSocket) │
  └────────────┘└─────┬─────┘       └────────────────────────┘
                      │
                      ▼
         ┌─────────────────────────┐
         │      Celery Worker      │
         │   (Async Backtests &    │
         │      Data Sweeps)       │
         └─────────────────────────┘
```

---

## Core Capabilities

### 1. Market Data & Options Archive
- **Real-Time Streaming**: Real-time market tick ingestion via WebSocket (`wss://socket.india.delta.exchange`).
- **3-Year BTC Options Archive**: High-resolution 1-minute historical mark prices for all listed and expired BTC calls and puts.
- **Atomic Partitioning**: Gzipped CSVs stored in date/symbol partitions (`btc-options-1m/year/date/SYMBOL.csv.gz`) indexed via SQLite (`coverage.sqlite`).
- **Interactive Archive Viewer**: Filter by UTC year, date, option type (CE/PE), and expiry (0DTE, 1DTE, 2DTE, weekly, monthly).

### 2. Strategy Engine & Backtesting
- **BTC ATM Short Straddle**:
  - Replays historical intraday options sessions.
  - Dynamically identifies ATM call/put strike pairs at entry IST time (default 10:00 AM IST).
  - Configurable exit rules: stop loss (% or points), profit targets, max USD exit cap, and scheduled exit (up to 17:30 IST contract expiry).
  - Multi-session parameter sweeps and grid evaluations.
  - Generates comprehensive trade ledgers, leg fill details, P&L in USD/INR, and drawdown analysis.
- **Technical Indicators & Signal Strategies**:
  - Moving Average Crossover (SMA) and Relative Strength Index (RSI).
  - 20-bar lookback simulation engine with customizable round-trip fee deductions (default 0.1%).

### 3. Trading & Execution Simulator
- **Paper Broker**: Atomic paper execution engine filling orders at the current REST mark price.
- **Portfolio & Position Ledger**: Signed underlying units, real-time exposure calculation, and trade journal tracking.
- **Risk Management**: Order quantity and price validation filters prior to execution.

---

## Project Structure

```
├── backend/
│   ├── app/
│   │   ├── backtesting/          # Simulation engine, portfolio tracking, metrics, straddle runner
│   │   ├── core/                 # Config, security (bearer auth), logging, exceptions
│   │   ├── db/                   # Async SQLAlchemy engine, session management, base model
│   │   ├── integrations/         # Delta Exchange REST (HMAC-SHA256) & WebSocket clients
│   │   ├── models/               # Database ORM models (User, Market, Order, Position, Trade, etc.)
│   │   ├── repositories/         # Database persistence layers
│   │   ├── routes/               # FastAPI route controllers
│   │   ├── schemas/              # Pydantic request/response schemas
│   │   ├── services/             # Core business logic
│   │   ├── strategies/           # Strategy implementations (BTC Straddle, MA, RSI)
│   │   ├── trading/              # Paper broker, execution engine, risk manager
│   │   └── workers/              # Celery task definitions (backtesting & sweep workers)
│   ├── alembic/                  # Database migration scripts
│   ├── scripts/                  # CLI utilities (parameter sweep, straddle backtester)
│   ├── tests/                    # Unit and integration test suites
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/                  # Axios HTTP client and typed endpoint handlers
│   │   ├── components/           # Charts (Recharts), calendar pickers, data tables, forms
│   │   ├── pages/                # Dashboard, Markets, BTC Options, Strategies, Backtesting, Orders, etc.
│   │   ├── services/             # WebSocket streaming service
│   │   └── types/                # TypeScript interfaces
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── package.json
│   └── vite.config.ts
├── docker/                       # PostgreSQL initialization SQL
├── scripts/
│   ├── setup.sh                  # Bootstrap development environment & start Docker
│   ├── migrate.sh                # Run database migrations
│   └── download_option_marks.py  # BTC options mark-price backfill script
├── docker-compose.yml            # Local development orchestration
├── docker-compose.prod.yml       # Production Docker Compose overrides
└── vercel.json                   # Vercel multi-service deployment configuration
```

---

## API Reference

All protected endpoints require a Bearer token in the `Authorization` header: `Authorization: Bearer <API_TOKEN>`.

### Authentication & Users
- `GET /api/session` — Validate operator or user session.
- `GET /api/users` — List workspace users.
- `POST /api/users` — Provision a new user account with personal access token.
- `GET /api/users/me` — Retrieve current authenticated profile.

### Markets & Options Data
- `GET /api/markets` — Retrieve snapshot history.
- `POST /api/markets/{symbol}` — Fetch and record current mark price from Delta Exchange.
- `GET /api/markets/btc-options` — Paginated query across the 1-minute BTC options archive.
- `GET /api/ws/{symbol}` — WebSocket stream for live ticker prices.

### Strategies & Backtesting
- `GET /api/strategies` — List registered strategies.
- `POST /api/strategies` — Register a strategy configuration.
- `GET /api/backtests` — View backtest history.
- `POST /api/backtests` — Enqueue hourly signal simulation job.
- `POST /api/backtests/btc-atm-straddle` — Enqueue BTC ATM short straddle backtest job.
- `POST /api/backtests/btc-atm-straddle/summary` — Enqueue aggregate summary calculation.
- `POST /api/backtests/btc-atm-straddle/sweep` — Run parameter sweep across date ranges.
- `GET /api/backtests/jobs/{job_id}` — Query status and results of a Celery background task.
- `GET /api/backtests/jobs/{job_id}/sweep-export` — Download compressed CSV sweep report.

### Orders, Positions & Trades
- `GET /api/orders` — Order history.
- `POST /api/orders` — Place atomic paper order at current market price.
- `GET /api/positions` — Active position ledger with net signed quantities.
- `GET /api/trades` — Historical fill ledger.

---

## Deployment Options

### Option 1: Vercel Multi-Service Deployment

This repository is configured for [Vercel Services](https://vercel.com/docs/services) using `vercel.json` at the root:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "services": {
    "backend": {
      "root": "backend",
      "framework": "fastapi",
      "entrypoint": "app/main.py"
    },
    "frontend": {
      "root": "frontend",
      "framework": "vite",
      "bindings": [
        {
          "type": "service",
          "service": "backend",
          "format": "url",
          "env": "BACKEND_URL"
        }
      ]
    }
  },
  "rewrites": [
    { "source": "/docs", "destination": { "service": "backend" } },
    { "source": "/openapi.json", "destination": { "service": "backend" } },
    { "source": "/health", "destination": { "service": "backend" } },
    { "source": "/api/(.*)", "destination": { "service": "backend" } },
    { "source": "/(.*)", "destination": { "service": "frontend" } }
  ]
}
```

#### Deploying to Vercel:
1. Connect this repository to your Vercel project.
2. Configure environment variables in the Vercel dashboard:
   - `DATABASE_URL`: Serverless PostgreSQL connection string (e.g. Neon, Supabase, AWS RDS).
   - `API_TOKEN`: Secret workspace operator token.
   - `REDIS_URL`: Managed Redis instance (e.g. Upstash).
3. Test locally using the Vercel CLI:
   ```bash
   vercel dev
   ```

---

### Option 2: Docker Compose (Self-Hosted)

For full local development with bundled PostgreSQL, Redis, and Celery workers:

1. **Bootstrap & Start**:
   ```bash
   ./scripts/setup.sh
   ```
   *Creates `.env` with secure random secrets and starts all containers.*

2. **Access the Terminal**:
   - Web UI: [http://localhost:8080](http://localhost:8080)
   - Interactive OpenAPI Docs: [http://localhost:8080/docs](http://localhost:8080/docs)
   - Paste the `API_TOKEN` from `.env` in **Settings** to authorize requests.

3. **Database Migrations**:
   ```bash
   ./scripts/migrate.sh
   ```

4. **Historical Options Data Backfill (Optional)**:
   ```bash
   docker compose up -d archive
   docker compose logs -f archive
   ```

---

## Local Development (Without Docker)

### Backend
```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

export DATABASE_URL="postgresql+asyncpg://algo:password@localhost:5432/algo"
export API_TOKEN="your-dev-secret-token"
export REDIS_URL="redis://localhost:6379/0"

# Run tests & lint
pytest
ruff check .

# Start development server
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```
The Vite development server runs on `http://localhost:5173` and automatically proxies `/api` requests to `BACKEND_URL` (defaults to `http://localhost:8000`).
