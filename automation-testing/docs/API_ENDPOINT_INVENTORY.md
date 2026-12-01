# API Endpoint Inventory (76 OpenAPI Operations)

Discovered directly from `app.openapi()` in `backend/app/main.py`:

| Group | Count | Endpoints |
|---|---:|---|
| **Health** | 1 | `GET /health` |
| **Auth** | 12 | `POST /api/auth/signup`, `verify-email`, `resend-otp`, `login`, `logout`, `forgot-password`, `reset-password`, `google/callback`, `supabase/callback`; `GET providers`, `session`, `google/url` |
| **Profile & Settings** | 14 | `GET/PUT /api/profile`, `PUT password`, `PUT/DELETE delta-key`, `nvidia-nim`, `operator-token`, `POST/DELETE google/link`, `POST supabase/link`, `GET/PUT/DELETE /api/settings/delta` |
| **Dashboard** | 2 | `GET /api/dashboard/summary`, `POST /api/dashboard/ai-insights` |
| **Backtests & Quant** | 19 | `GET completeness`, `btc-atm-straddle/dates`, `automation/dates`, `saved`, `saved/{id}`, `jobs/{id}`, `jobs/{id}/sweep-export`, `automation/{id}/runs`, `automation/{id}/heatmap`, `automation-download/{token}`; `POST btc-atm-straddle`, `summary`, `entry-reference`, `sweep`, `automation`, `automation/preview`, `automation/{id}/export`, `option-buying`, `monte-carlo`, `walk-forward`; `DELETE saved/{id}` |
| **Algo Trading** | 7 | `GET/POST /api/algos`, `PUT/DELETE /api/algos/{id}`, `POST toggle`, `evaluate`, `emergency-stop` |
| **Portfolio** | 13 | `GET overview`, `day/{day}`, `active`, `intraday`, `history`, `option-chain`; `POST orders`, `positions/close`, `straddle`, `track-now`; `PUT/DELETE orders/{id}` |
| **Journal** | 4 | `GET/POST /api/journal`, `PUT/DELETE /api/journal/{id}` |
| **AI Advisor** | 2 | `GET /api/ai/models`, `POST /api/ai/advise` |
| **Total** | **76** | Covered by `automation-testing/api/tests/contract/test_openapi_coverage.py` + domain suites |
