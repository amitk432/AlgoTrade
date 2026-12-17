# Design System — Warm Glass (`Delta Research Terminal`)

The active frontend styling and UI primitives use the **Warm Glass** design system introduced in December 2026 (`frontend/src/design/`). Legacy pre-redesign references are preserved in [`archive-v1/`](archive-v1/MASTER.md) and [`archive-21st/`](archive-21st/DESIGN.md).

---

## 1. CSS Layering & Entrypoint
Imported in exact cascade order in `frontend/src/main.tsx`:
1. [`frontend/src/style.css`](../../frontend/src/style.css) — base typography (`Inter`), reset, layout primitives, legacy table/chart overrides.
2. [`frontend/src/spatial.css`](../../frontend/src/spatial.css) — structural grid/shell & viewport height rules (`100dvh` auth landing, workspace-view containers).
3. [`frontend/src/design/glass.css`](../../frontend/src/design/glass.css) — owns all Warm Glass tokens (`--surface`, `--surface-2`, `--border`, `--accent: #187866`, `--accent-2: #d9853a`, `--accent-3: #7458e8`, `--gain: #13805a`, `--loss: #cc3b2c`, `--warn: #a8650a`), frosted shell styles, and `g-*` primitives.
4. Per-page CSS modules in [`frontend/src/design/pages/`](../../frontend/src/design/pages/): `algo.css`, `auth.css`, `backtest.css`, `gold-backtest.css`, `health.css`, `portfolio.css`, `risk.css`, `settings.css`.

Charts consume live CSS custom properties via [`frontend/src/utils/chartTheme.ts`](../../frontend/src/utils/chartTheme.ts) so Light, Dark, and System color themes stay synchronized cleanly.

---

## 2. Core Primitives (`frontend/src/design/`)
- **`Glass.tsx`:** Composable layout & metric primitives — `PageHero`, `StatStrip`, `HeroCard`, `KpiCard`, `Bento`, `Panel`, `Pill`, `Row`, `Rows`, `Segmented`, `Avatar`, `Money`, `Delta`, `Gauge`, `SegBar`, `Sparkline`, `ThinBars`, `MiniBars`, `Empty`.
- **`TopNav.tsx` & `Logo.tsx`:** Top navigation grouping **Terminal · BTC Backtest · Gold Backtest · BTC Algo · Gold Algo · Positions · Portfolio · History · Risk Center · Settings · Health**, paired with quick-jump `⌘K / Ctrl+K` `CommandPalette`, `MarketTicker`, `TradingModeControl`, `EmergencyStopControl`, `ThemeSwitch`, and `NotificationCenter`.
- **`statusReasons.ts`:** Consistent human-readable labels & badge tones (`algoReason`, `cycleExitLabel`, `cycleReason`, `orderReason`, `exitReason`).
- **`MotionLayer.tsx` & `countText.ts`:** GSAP-powered panel transitions and tabular numeric count-up (`data-animate`), honoring `prefers-reduced-motion` and skipping masked balances (`••••`).

---

## 3. UI Controls & Accessibility Conventions
- **Single Tri-State Theme Switch (`ThemeSwitch.tsx`):** Cycles `light` -> `dark` -> `system` (default `system`), persisted in `localStorage["delta-theme"]` and mirrored onto `<html data-theme data-color>`.
- **Confirmations & Portals (`ConfirmDialog.tsx`, `ModalBackdrop.tsx`):** Destructive/high-risk mutations (Live Mode enablement requiring `ENABLE LIVE TRADING`, Emergency Stop close-all requiring `CLOSE ALL`, Balance Protection updates, API credential deletion, strategy removal) render in portal-backed confirmation dialogs with explicit tone (`warning` / `danger`) and structured detail summaries.
- **No Horizontal Overflow:** Workspace pages & pop-ups use `minmax(0, 1fr)` grids, wrapping action strips, and card conversion at mobile widths (`360px`–`430px`).
