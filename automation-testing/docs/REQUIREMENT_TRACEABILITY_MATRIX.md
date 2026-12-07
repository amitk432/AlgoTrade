# Requirement Traceability & Test Coverage Matrix

| Req ID | Module | Requirement | Automated Test IDs | Priority |
|---|---|---|---|---|
| REQ-AUTH-01 | Auth | Signup, OTP, Login, Logout, Token Isolation | `AUTH-API-001..006`, `AUTH-UI-001..003` | P0 |
| REQ-PROF-01 | Profile | Defaults, Encrypted Keys, Masking, Protection | `PROFILE-API-001..004`, `PROFILE-UI-001..002` | P0 |
| REQ-DASH-01 | Dashboard | Snapshot, Sideways Readiness, AI Coach | `DASHBOARD-API-001..002`, `DASHBOARD-UI-001` | P1 |
| REQ-BT-01 | Strategy Backtest | Hybrid Replay, Causal Candles, 4,032 Matrix | `BT-API-001..005`, `BT-MATRIX-*`, `BT-FIN-001` | P0 |
| REQ-AUTO-01 | Optimization | Multi-Range Sweep, Preview, Ranking | `AUTO-API-001..004`, `AUTO-UI-001` | P1 |
| REQ-OB-01 | Option Buying | $2–$10 after 14:30 IST, 20x+, BTC Move Reason | `OB-API-001..003`, `OB-UI-001` | P1 |
| REQ-GOLD-01 | Gold Backtesting & Paper | XAUTUSD Candle Backtest, Draft Creation, Combined Algo & Paper UI | `GOLD-BT-*`, `ALGO-E2E` | P1 |
| REQ-ALGO-01 | Algo Trading | Lifecycle, `% Entry`/`Points`/`USD` SL/TP, Emergency Stop | `ALGO-API-001..006`, `ALGO-E2E-001`, `ALGO-UI-001` | P0 |
| REQ-PORT-01 | Portfolio | Overview, Realizable UPNL, Orders, Option Chain, Risk | `PORTFOLIO-API-001..006`, `PORTFOLIO-UI-001..002` | P0 |
| REQ-PROT-01 | Protection | Hard Loss, Trailing Floor, Breakeven, Concurrency | `PROTECTION-FIN-001..008` | P0 |
| REQ-JRN-01 | Journal | CRUD, Mistake Tags, CSV Export | `JOURNAL-API-001..003`, `JOURNAL-UI-001` | P2 |
| REQ-SEC-01 | Security | Auth Bypass, IDOR, SQLi, XSS, No Live Orders | `SEC-001..006` | P0 |
| REQ-NFR-01 | NFR | Accessibility (WCAG), Responsive (`375px–1920px`), Perf | `A11Y-001`, `RESP-001`, `PERF-001` | P1 |
