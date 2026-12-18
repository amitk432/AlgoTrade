# Delta Research — XM / MT5 integration implementation pack

Date: 2026-12-18 | Proposed extension to PRD v2.0 | Repository: `algo-trading-platform`

## Read first
This is an implementation specification, not implemented code or proof of broker connectivity. The source baseline is the supplied root `PRD.md` and `README.md` (December 17, 2026). The user subsequently clarified the current deployment is an HP Intel Core i7 laptop with 16 GB RAM, superseding the OCI 1 GB assumption for current operations. OS, Docker/WSL/native topology, actual disk space, XM account platform/type/server, account currency, instrument names, history and data-sharing permissions are unverified. No repository code beyond those documents has been reviewed.

Design: add `/backtesting?asset=mt5` to the unified existing workspace; Windows-native MT5 acquisition if Windows is available; immutable local data snapshots; Linux-compatible offline simulation; existing React/FastAPI/Postgres/Celery/Redis and Warm Glass. Do not build a separate app or connect to live MT5 orders. The previous standalone MT5 PRD is superseded for integration decisions. No real trading advice is intended.

## Files and order
1. `01_PRD_ADDENDUM.md` — product scope and acceptance criteria.
2. `02_TECHNICAL_DESIGN.md` — architecture, file mapping, execution model, data and deployment.
3. `03_API_DATA_CONTRACTS.md` — proposed interfaces, job states, manifests, authorization, persistence.
4. `04_QA_AND_ROLLOUT.md` — phased implementation, financial fixtures, tests, local deployment and rollback.
5. `05_AGENT_PROMPTS.md` — complete common implementation prompt, phase-specific handoffs and Antigravity/Claude Code/Codex usage.

Copy this folder into `docs/mt5/` in the existing repository. Preserve original files and existing code; merge the proposed addendum into root PRD and README only after verifying actual architecture. Run the common prompt plus exactly one tool-specific instruction block. Use phase prompts sequentially if context is limited. Avoid parallel agents editing the same files. Review git diff and evidence before accepting each phase. The coding agent should discover real repository paths and contracts rather than treating proposed paths or schema names as existing facts.

## MVP choices and gates
- Local laptop, no new cloud/VPS, no Wine by default. If Windows host: MT5 desktop and separate Windows Python environment. If Linux-only host: use an authorized Windows machine or Windows VM for export; do not assume native MT5 package support. Offline fixture mode remains usable.
- Manual CLI snapshot sync on the same disk first; no browser-supplied filesystem paths or public bridge. Dashboard uses imported datasets. Optional authenticated agent control follows later.
- XAUUSD as illustrative first symbol (exact broker symbol discovered), single symbol, fixed lot, one position, EMA crossover and buy-and-hold baseline. Three years is a target, not guaranteed. USD virtual account and supported linear FX/CFD modes first. No assumptions about XM fee, contract size, spread, leverage or swap.
- Candle replay MVP; genuine tick replay phase 2; sweeps/walk-forward phase 3. Never label candle approximations real ticks.
- Broker data access and redistribution must be permitted. Default private dataset/run visibility unless operator explicitly approves workspace sharing; existing Delta shared runs unchanged.
- Do not store or request XM passwords in the web app. Use an already signed-in terminal or permitted read-only/investor credentials locally. Disable automated trading for the terminal when possible. No live order API in this module.

## Upstream evidence / reference links
- Existing repository root PRD: sections 3, 4.1, 4.3, 4.4, 4.8, 4.10, 5; README: architecture, repository tree, Backtesting, API reference, local development, QA, deployment.
- MetaQuotes Python API: https://www.mql5.com/en/docs/python_metatrader5
- Package distributions: https://pypi.org/project/MetaTrader5/
- Candle retrieval and terminal history limits: https://www.mql5.com/en/docs/python_metatrader5/mt5copyratesrange_py
- Tick retrieval: https://www.mql5.com/en/docs/python_metatrader5/mt5copyticksrange_py
- Symbol properties: https://www.mql5.com/en/docs/python_metatrader5/mt5symbolinfo_py
- Current-condition profit and margin reference only: https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcprofit_py and https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcmargin_py

Where relevant, verify local regulatory rules and broker terms before accessing or distributing data. The system is research-only, not an instruction to open, fund or trade an account.
