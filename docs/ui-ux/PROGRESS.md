# UI/UX Redesign & Verification Progress

## Milestones
1. **v0 Workstation Draft (Nov 18, 2026):** Initial dense light/dark layout specification archived in [`docs/design/archive-21st/`](../design/archive-21st/DESIGN.md).
2. **v1 Terminal Redesign (Nov 30 – Dec 8, 2026):** Collapsible sidebar, dark-first trading shell (`style.css`), mobile drawer, and notification center; pre-redesign token snapshots archived in [`docs/design/archive-v1/`](../design/archive-v1/MASTER.md) (`tag: pre-redesign-backup-20261208`).
3. **Lime Ledger & Spatial Shell (Dec 12, 2026):** Added `spatial.css` layout refinements, `ConfirmDialog` portal confirmations, and GSAP numeric/panel transitions (`frontend/src/motion/MotionLayer.tsx`).
4. **Warm Glass Design System (Dec 15–16, 2026):** Unified frosted glass aesthetic (`frontend/src/design/Glass.tsx`, `glass.css`, `pages/*.css`), tri-state `ThemeSwitch`, clean top navigation rail, portal `InfoTip` tooltips, status reason badges, creator `Avatar` badges on Shared Backtests, and non-scrolling responsive modals.

## Visual & Accessibility Verification
- Baseline screenshots for `v1` (`11` routes × `4` viewports × `2` themes) live under `docs/ui-ux/screenshots/v1/`.
- Automated Playwright visual regression specs and local mocked audit scripts live in [`automation-testing/ui/`](../../automation-testing/ui/):
  - `make -C automation-testing test-visual` (pinned Playwright Chromium login baselines)
  - `make -C automation-testing test-accessibility` (Axe-core WCAG checks)
  - `make -C automation-testing test-responsive` (`360px`–`1920px` responsive checks)
- Active design specification: [`docs/design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md).
