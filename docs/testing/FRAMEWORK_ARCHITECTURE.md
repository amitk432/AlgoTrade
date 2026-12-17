# Framework architecture

The existing `automation-testing/` tree remains the QA entry point. Backend unit and PostgreSQL integration tests stay in `backend/tests`. Fast in-process HTTP tests use the actual FastAPI routers, an isolated SQLite database and explicit boundary fakes. Playwright tests drive the normal Vite app with per-context synthetic API fixtures. Tests with worker and broker dependencies belong in the isolated Compose stack or on disposable CI services.

The mock exchange ledger uses HTTPX MockTransport at the exchange client boundary. It records method and path, tracks open positions and fills, checks the expected mutation sequence and preserves unrelated positions. A synthesized lost response occurs after the fill is committed to the fake state. The application client can look up the order without submitting a second entry. Real network access in API automation causes fixture teardown to fail even if application code catches the original connection error.

The test pyramid favors calculation, state and policy assertions in unit/API layers. Use browser coverage when accessibility, data presentation, navigation or user confirmation is material. Keep database concurrency assertions in PostgreSQL. SQLite provides quick persistence coverage and does not emulate PostgreSQL advisory locks.

Each hosted suite publishes explicit evidence. The aggregator consumes named reports, records missing or malformed files and deduplicates repeated executions by runner, case and browser. Reporting builds Allure-compatible results and executive HTML/CSV from sanitized fields. The Gmail layer consumes those results independently of application mail.

Configuration is split among GitHub environments, `config/quality-gates.json`, Playwright projects and the test Compose file. Test fixtures own synthetic credentials, scratch storage and external interactions. Workflow dispatch and protected environment configuration own release credentials.
