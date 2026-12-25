# Delta Research Documentation Index

Organized documentation for **Delta Research** (`algo-trading-platform`). Top-level overview, product specification, and release history live at the repository root:

- [Project Overview & Quick Start](../README.md)
- [Product Requirements Document (PRD v2.0)](../PRD.md)
- [Release Changelog](../CHANGELOG.md)

## Documentation Folders

### Architecture (`docs/architecture/`)
| Document | Scope |
|---|---|
| [System Architecture](architecture/SYSTEM_ARCHITECTURE.md) | Process isolation, FastAPI routers, services, repositories, ORM tables (`14`), workers, Redis/PostgreSQL/DuckDB data flow |
| [Options Backtest Engine](architecture/OPTIONS_BACKTEST_ENGINE.md) | Hybrid tick + 1m causal replay, Delta India fee + 18% GST schedule, observed-premium SL/TP/Trailing fills, 25 MB run guard, daily timeline compression |
| [Gold Workspace](architecture/GOLD_WORKSPACE.md) | Gold (`XAUT`) options straddle live/paper execution & backtesting vs Gold (`XAUTUSD`) perpetual futures research-only engine and public tick recorder |

### Design & UI/UX (`docs/design/` & `docs/ui-ux/`)
| Document | Scope |
|---|---|
| [Warm Glass Design System](design/DESIGN_SYSTEM.md) | Active frontend theme tokens, `Glass.tsx` primitives, per-page CSS modules, Light/Dark/System mode, GSAP `MotionLayer`, component structure |
| [UI/UX Progress Log](ui-ux/PROGRESS.md) | History from prototype -> terminal redesign -> Warm Glass makeover and Playwright visual audit workflow |
| [Archive v1 (`design/archive-v1/`)](design/archive-v1/MASTER.md) | Pre-redesign Dec 8 terminal tokens & page specs (archived reference) |
| [Archive 21st (`design/archive-21st/`)](design/archive-21st/DESIGN.md) | Nov 18 initial UI workstation draft (archived reference) |

### Production readiness (`docs/engineering/`)
| Document | Scope |
|---|---|
| [Final Report](engineering/FINAL_REPORT.md) & [Tracker](engineering/IMPLEMENTATION_TRACKER.md) | Status of all 32 requirements, tests and open items |
| [Audit](engineering/PROJECT_AUDIT.md) & [Plan](engineering/IMPLEMENTATION_PLAN.md) | Baseline, findings and order of work |
| [Performance](engineering/PERFORMANCE_REPORT.md) & [Security](engineering/SECURITY_REPORT.md) | Measurements, fixes and remaining risks |
| [Architecture](engineering/ARCHITECTURE.md), [Deployment](engineering/DEPLOYMENT_GUIDE.md), [Rollback](engineering/ROLLBACK_GUIDE.md), [Backup](engineering/BACKUP_AND_RECOVERY.md), [Monitoring](engineering/MONITORING_AND_ALERTING.md) | Runbooks |

### Operations & Deployment (`docs/operations/` & `deploy/oci/`)
| Document | Scope |
|---|---|
| [Deployment & Environments](operations/DEPLOYMENT_AND_ENVIRONMENTS.md) | Local Docker Compose, standalone local dev, environment variables, Alembic migration rules, GitHub Actions CI/CD |
| [OCI 1 GB Micro VM Operations](../deploy/oci/MICRO.md) | Memory limits, CPU shares, micro compose topology, health checks, rollback runbook |

### QA & Testing (`docs/testing/`)
| Document | Scope |
|---|---|
| [Project Test Audit](testing/PROJECT_TEST_AUDIT.md) | System behaviors, release risks, and test scope |
| [Requirements Discrepancies](testing/REQUIREMENTS_DISCREPANCIES.md) | Reconciled rules across code, commits, PRD, and changelog |
| [Source Inventory](testing/SOURCE_INVENTORY.md) | Verified module map, React routes, OpenAPI methods (`86`), ORM tables (`14`), Alembic revisions (`001`–`031`) |
| [Test Strategy](testing/TEST_STRATEGY.md) & [Execution Guide](testing/TEST_EXECUTION_GUIDE.md) | Automation tiers, Make commands, Docker Compose QA stack, Playwright/API runners |
| [Final Implementation Report](testing/FINAL_IMPLEMENTATION_REPORT.md) | Latest verified QA pass/fail summary, coverage metrics, open defects |
| [Catalog & Matrices](testing/MASTER_TEST_CASE_CATALOG.html) | Generated [Test Catalog](testing/MASTER_TEST_CASE_CATALOG.html), [API Inventory](testing/API_ENDPOINT_INVENTORY.html), [Traceability Matrix](testing/REQUIREMENTS_TRACEABILITY_MATRIX.html), and [Backtest Matrix Params](testing/BACKTEST_PARAMETER_INVENTORY.md) |

### Research & Scripts
| Resource | Scope |
|---|---|
| [BTC Straddle Optimization Study](../research/btc_straddle_optimization/README.md) | Multi-phase local quant study (`config/`, `scripts/`, `charts/`, [Master Markdown Report](../research/btc_straddle_optimization/reports/BTC_Straddle_Research_Report.md)) |
| [Root Operations & Archive Scripts](../scripts/README.md) | Docker bootstrap (`setup.sh`, `migrate.sh`) and offline DuckDB archive tools |
| [Backend Runtime CLIs](../backend/scripts/README.md) | Containerized Gold sync/recorder (`gold_data`, `gold_recorder`), backtest sweeps, demo seed, sample email CLI |
| [Automation Framework](../automation-testing/README.md) | Dedicated UI, API, financial oracle, security, Locust performance, and backtest-matrix QA workspace |


### XM / MetaTrader 5 research (`docs/mt5/`)

- [Integration specification and phase sequence](mt5/00_START_HERE.md)
- [Implementation plan](mt5/IMPLEMENTATION_PLAN.md)
- [Local setup, Windows collector, API contracts and rollback](mt5/LOCAL_RUNBOOK.md)
- [Implementation and verification report](mt5/IMPLEMENTATION_REPORT.md)

- [Multi-broker MT5 connections, live data, and algo trading](mt5/MULTI_BROKER_LIVE_RUNBOOK.md)
- [Multi-broker implementation and verification](mt5/MULTI_BROKER_IMPLEMENTATION_REPORT.md)

- [Delta Neutral same-day BTC and Gold options](DELTA_NEUTRAL.md)
