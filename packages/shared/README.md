# Shared Platform Core (`packages/shared`)

Both `apps/algo-trading` (OCI) and `apps/backtesting` (HP) share a single source of truth without code duplication:

- **Shared Backend Core (`backend/app/`):**
  - `core/` — config (`APP_MODE`), security, logging, exceptions
  - `db/` — async SQLAlchemy engine, advisory locks, Alembic migrations
  - `integrations/delta_exchange/` — REST keep-alive client & real-time WebSocket L2 feed
  - `services/` — `auth_service`, `delta_credentials`, `email_*`, `mailer`, `nvidia_nim`, `finance_math`, `trading_permissions`
  - `routes/` — `auth_route`, `profile_route`, `settings_route`, `ai_route`
- **Shared Frontend Core (`frontend/src/`):**
  - `appMode.ts` — compile-time mode (`full | algo | backtesting`)
  - `design/`, `components/ui/`, `components/modals/`, `components/forms/`, `api/`, `motion/`, `theme.ts`
