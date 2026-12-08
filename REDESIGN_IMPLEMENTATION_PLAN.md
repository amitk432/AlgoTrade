# Delta Research Terminal — Complete UI Redesign Implementation Plan

> **Backup Tag:** `pre-redesign-backup-20261208`  
> **Design System:** `design-system/delta-research-terminal/`  
> **Principle:** Zero functionality changes — only UI/UX improvements

---

## 🎯 Design Vision

**Theme:** "Professional Trading Terminal — Dark Mode First"  
**Personality:** Precise, data-dense, responsive, trustworthy  
**Differentiator:** Living data animations (counters, charts, live feeds) + GSAP choreography

### Core Design Decisions

| Aspect | Decision | Rationale |
|--------|----------|-----------|
| **Base Theme** | OLED Dark (`#020617`) | Eye-friendly for long sessions, professional trader expectation |
| **Accent** | Green `#22C55E` (profit) / Red `#EF4444` (loss) | Semantic color coding, not decorative |
| **Typography** | Fira Code (mono) + Fira Sans (UI) | Technical precision, readable at small sizes |
| **Density** | High (8/10) | Dashboard/data-tool needs information density |
| **Motion** | Standard (7/10) | Meaningful animations for data flow, not decoration |
| **Variance** | Balanced (7/10) | Modern but not experimental |

---

## 📦 Implementation Phases

### Phase 0: Foundation (Week 1)
**Goal:** Design tokens, global styles, component primitives

| Task | Files | Effort |
|------|-------|--------|
| 0.1 Install/configure Motion (framer-motion → motion) | `package.json`, imports | 2h |
| 0.2 Create CSS token system from `tokens.css` | `frontend/src/styles/tokens.css` | 3h |
| 0.3 Set up Google Fonts (Fira Code + Fira Sans) | `index.html`, `style.css` | 1h |
| 0.4 Create base component library (Button, Input, Card, Table, Modal, Tooltip, Toast, Badge, KPI, Avatar, Toggle, Dropdown, Tabs, Skeleton, Progress, Spinner, Avatar, Nav, CommandPalette) | `frontend/src/components/ui/` | 16h |
| 0.5 GSAP integration + reduced-motion guard | `frontend/src/utils/gsap.ts` | 4h |
| 0.6 Theme provider (light/dark/system) + persistence | `frontend/src/context/ThemeContext.tsx` | 4h |
| 0.7 Responsive breakpoint system + container queries | `frontend/src/styles/layout.css` | 3h |

**Deliverable:** Storybook-ready component library with all primitives

---

### Phase 1: Layout Shell & Navigation (Week 1-2)
**Goal:** App shell, navigation rail, topbar, bottom nav, command palette

| Task | Files | Effort |
|------|-------|--------|
| 1.1 App shell layout (CSS Grid) | `App.tsx`, `style.css` | 4h |
| 1.2 Navigation Rail (collapsible, mobile drawer) | `components/ui/NavRail.tsx` | 6h |
| 1.3 Topbar (brand, market ticker, trading mode, emergency stop, notifications, profile menu) | `components/ui/Topbar.tsx` | 8h |
| 1.4 Workspace Dock (primary navigation) | `components/ui/WorkspaceDock.tsx` | 4h |
| 1.5 Bottom Navigation (mobile) | `components/ui/BottomNav.tsx` | 3h |
| 1.6 Command Palette (⌘K) with all actions | `components/ui/CommandPalette.tsx` | 6h |
| 1.7 Market Ticker component (live BTC/XAUT) | `components/ui/MarketTicker.tsx` | 4h |
| 1.8 Trading Mode Control (Read Only / Close Only / Live / Disconnected) | `components/ui/TradingModeControl.tsx` | 4h |
| 1.9 Emergency Stop Control | `components/ui/EmergencyStopControl.tsx` | 3h |
| 1.10 Balance Visibility Toggle (global) | `components/ui/BalanceVisibility.tsx` | 2h |

**Deliverable:** Complete shell — all pages render inside, navigation works

---

### Phase 2: Dashboard Page (Week 2)
**Goal:** KPI strip, market monitor, AI insights, trade history

| Task | Files | Effort |
|------|-------|--------|
| 2.1 KPI Strip with animated counters | `pages/DashboardPage.tsx` + `components/dashboard/KPIStrip.tsx` | 6h |
| 2.2 Market Monitor Card (BTC sideways + ATM straddle) | `components/dashboard/MarketMonitor.tsx` | 6h |
| 2.3 AI Insights Modal (split view + P&L matrix chart) | `components/dashboard/AIInsightsModal.tsx` | 8h |
| 2.4 Trade History Table (virtualized, sortable, live updates) | `components/dashboard/TradeHistoryTable.tsx` | 6h |
| 2.5 Portfolio Protection Card (live status) | `components/dashboard/ProtectionCard.tsx` | 4h |
| 2.6 Page load choreography (staggered entrance) | `DashboardPage.tsx` (GSAP timeline) | 3h |
| 2.7 Live data update animations (counters, sparklines) | `useLiveData.ts` hook | 4h |
| 2.8 Keyboard shortcuts (⌘K, G+D, etc.) | `useKeyboardShortcuts.ts` | 2h |

**Deliverable:** Dashboard matches `pages/dashboard.md` spec exactly

---

### Phase 3: Backtesting Page (Week 2-3) — **HIGHEST ANIMATION PRIORITY**
**Goal:** Parameter panel, equity curve with data-flow animation, results

| Task | Files | Effort |
|------|-------|--------|
| 3.1 Three-column layout (params / chart / results) | `pages/Backtesting.tsx` | 4h |
| 3.2 Parameter Panel (accordions, validation, presets) | `components/backtest/ParameterPanel.tsx` | 8h |
| 3.3 **Equity Curve Chart** (Lightweight Charts + GSAP path drawing) | `components/backtest/EquityCurveChart.tsx` | 16h |
| 3.4 Drawdown Chart (synced crosshair) | `components/backtest/DrawdownChart.tsx` | 4h |
| 3.5 Monthly Heatmap (cell wave animation) | `components/backtest/MonthlyHeatmap.tsx` | 6h |
| 3.6 Trade Markers (pulse animation on entry/exit) | `components/backtest/TradeMarkers.tsx` | 6h |
| 3.7 Replay Controls (play/pause/speed/scrubber) | `components/backtest/ReplayControls.tsx` | 6h |
| 3.8 Results Panel (KPIs, trade table, exports, AI review) | `components/backtest/ResultsPanel.tsx` | 8h |
| 3.9 **Run Animation Sequence** (skeleton → data → chart draw → markers pulse) | `Backtesting.tsx` (GSAP timeline) | 6h |
| 3.10 Automation/Sweep Heatmap (cell wave + hover lift) | `components/backtest/SweepHeatmap.tsx` | 8h |
| 3.11 Data Source Badges (ticks/hybrid/candles/deribit) | `components/backtest/DataSourceBadges.tsx` | 3h |
| 3.12 Asset Switcher (BTC/Gold Options/Gold Futures) | `components/backtest/AssetSwitcher.tsx` | 3h |

**Deliverable:** Backtesting page with **living data animations** — the signature feature

---

### Phase 4: Algo Trade Page (Week 3)
**Goal:** Strategy list, live feed, detail panel, bottom tabs

| Task | Files | Effort |
|------|-------|--------|
| 4.1 Strategy Table (virtualized, sortable, status badges) | `components/algo/StrategyTable.tsx` | 8h |
| 4.2 Live Option Feed (spot + ATM + option chain) | `components/algo/LiveOptionFeed.tsx` | 8h |
| 4.3 Strategy Builder Modal (stepper, inline validation) | `components/algo/StrategyBuilderModal.tsx` | 12h |
| 4.4 Strategy Detail Slideover (params + equity + cycles + logs) | `components/algo/StrategyDetailPanel.tsx` | 10h |
| 4.5 Cycle Detail Modal (P&L statement + chart) | `components/algo/CycleDetailModal.tsx` | 6h |
| 4.6 Performance Tab (full-width chart + multi-select) | `components/algo/PerformanceTab.tsx` | 6h |
| 4.7 Activity Tab (execution log + expandable rows) | `components/algo/ActivityTab.tsx` | 6h |
| 4.8 Emergency Stop Confirmation Modal | `components/algo/EmergencyStopModal.tsx` | 3h |
| 4.9 Keyboard shortcuts (⌘+N, ⌘+E, ⌘+Shift+E) | `useAlgoShortcuts.ts` | 2h |

**Deliverable:** Complete trading desk experience

---

### Phase 5: Portfolio Page (Week 3-4)
**Goal:** Three sub-modules with shared intraday timeline

| Task | Files | Effort |
|------|-------|--------|
| 5.1 Overview Tab (KPIs, balance curve, daily P&L bars, ledger) | `components/portfolio/OverviewTab.tsx` | 10h |
| 5.2 Day Detail Modal (trades + 1m intraday chart) | `components/portfolio/DayDetailModal.tsx` | 6h |
| 5.3 Active Positions Tab (table + intraday timeline + order ticket) | `components/portfolio/ActiveTab.tsx` | 14h |
| 5.4 **Intraday Timeline Chart** (Canvas, spans, markers, selector) | `components/portfolio/IntradayTimelineChart.tsx` | 16h |
| 5.5 Order Ticket (sticky, validation, submit animation) | `components/portfolio/OrderTicket.tsx` | 8h |
| 5.6 SL/TP Summary Card (exact + estimated) | `components/portfolio/SLTPSummary.tsx` | 4h |
| 5.7 Trade History Tab (orders/fills toggle, virtualized) | `components/portfolio/HistoryTab.tsx` | 8h |
| 5.8 Order Detail Modal (timeline + chart snapshot) | `components/portfolio/OrderDetailModal.tsx` | 6h |
| 5.9 Position Row → Chart Highlight linking | `ActiveTab.tsx` (cross-component) | 3h |

**Deliverable:** Professional portfolio monitoring with live 1m timeline

---

### Phase 6: Profile / Settings (Week 4)
**Goal:** All settings sections with proper forms

| Task | Files | Effort |
|------|-------|--------|
| 6.1 Settings Layout (nav rail + content panel) | `pages/ProfilePage.tsx` | 4h |
| 6.2 API Keys Section (Delta + Operator, show/hide, test) | `components/profile/APIKeysSection.tsx` | 6h |
| 6.3 Trading Defaults (time pickers, validation) | `components/profile/TradingDefaultsSection.tsx` | 6h |
| 6.4 **Balance Protection** (hard loss, trailing SL, breakeven lock) | `components/profile/BalanceProtectionSection.tsx` | 10h |
| 6.5 SMTP/Digests (test email, interval picker) | `components/profile/SMTPSection.tsx` | 6h |
| 6.6 NVIDIA NIM (model dropdown with categories, verify) | `components/profile/NVIDIANIMSection.tsx` | 6h |
| 6.7 Security (password, 2FA, sessions, OAuth) | `components/profile/SecuritySection.tsx` | 6h |
| 6.8 Appearance (theme, density, animations, font preview) | `components/profile/AppearanceSection.tsx` | 6h |
| 6.9 Section transition animations | `ProfilePage.tsx` | 3h |

**Deliverable:** Complete settings experience

---

### Phase 7: System Health & Risk Center (Week 4)
**Goal:** Monitoring dashboard + risk analytics

| Task | Files | Effort |
|------|-------|--------|
| 7.1 System Health Status Cards (4-col, live pulses) | `pages/SystemHealthPage.tsx` | 6h |
| 7.2 Protection Status Card (large badge + metrics) | `components/system/ProtectionStatusCard.tsx` | 4h |
| 7.3 Worker Details + Log Stream (virtualized, pause) | `components/system/WorkerDetails.tsx` | 8h |
| 7.4 Risk Center KPIs + Position Risk Table | `pages/RiskPage.tsx` | 8h |
| 7.5 Greeks Breakdown (animated bars) | `components/risk/GreeksBreakdown.tsx` | 4h |
| 7.6 Scenario Analysis Cards | `components/risk/ScenarioAnalysis.tsx` | 4h |
| 7.7 Concentration Donut (segment draw animation) | `components/risk/ConcentrationDonut.tsx` | 4h |
| 7.8 Stress Test Sliders (real-time output) | `components/risk/StressTestSliders.tsx` | 6h |

**Deliverable:** Monitoring + risk analytics

---

### Phase 8: Gold (XAUT) Workspace (Week 4-5)
**Goal:** Market data, candle backtest, paper algos

| Task | Files | Effort |
|------|-------|--------|
| 8.1 Market Data Tab (futures chart + options chain) | `pages/GoldPage.tsx` | 8h |
| 8.2 Futures Chart (candlestick + volume + funding + drawings) | `components/gold/FuturesChart.tsx` | 12h |
| 8.3 Options Chain (ATM highlight, live updates) | `components/gold/OptionsChain.tsx` | 6h |
| 8.4 Candle Backtest Tab (strategy form + equity + replay) | `components/gold/CandleBacktestTab.tsx` | 12h |
| 8.5 Paper Algos Tab (list + live view modal) | `components/gold/PaperAlgosTab.tsx` | 8h |

**Deliverable:** Complete Gold workspace

---

### Phase 9: Shared Infrastructure (Week 5)
**Goal:** Hooks, utilities, performance, accessibility

| Task | Files | Effort |
|------|-------|--------|
| 9.1 TanStack Query optimization (staleTime, cache) | `frontend/src/api/*.ts` | 4h |
| 9.2 WebSocket/SSE integration for live feeds | `frontend/src/hooks/useLiveFeed.ts` | 8h |
| 9.3 Virtualized lists (react-window) for all tables | `components/ui/VirtualizedTable.tsx` | 6h |
| 9.4 Keyboard navigation system (focus management) | `frontend/src/hooks/useKeyboardNav.ts` | 4h |
| 9.5 ARIA live regions for all dynamic content | All pages | 4h |
| 9.6 Reduced motion support (global + per-component) | `frontend/src/utils/motion.ts` | 3h |
| 9.7 Color blind safe patterns (shapes + icons + text) | All charts/tables | 4h |
| 9.8 Performance audit (MotionScore, bundle size) | `npm run build && analyze` | 4h |
| 9.9 E2E tests (Playwright) for critical flows | `automation-testing/` | 8h |

**Deliverable:** Production-ready, accessible, performant

---

### Phase 10: Polish & Launch (Week 5-6)
**Goal:** Final QA, documentation, deployment

| Task | Effort |
|------|--------|
| 10.1 Cross-browser testing (Chrome, Firefox, Safari) | 4h |
| 10.2 Mobile responsive testing (375, 768, 1024, 1440) | 4h |
| 10.3 Accessibility audit (axe, manual keyboard) | 4h |
| 10.4 Design system documentation (Storybook) | 8h |
| 10.5 Component library published to internal registry | 4h |
| 10.6 Production deployment (OCI) | 2h |
| 10.7 Post-launch monitoring (errors, performance) | Ongoing |

---

## 🎬 Key Animation Specifications (Reference)

### Backtesting Equity Curve — "Data Travelling"
```typescript
// Path drawing: duration = trades * 50ms, max 3000ms
gsap.fromTo('.equity-path', 
  { drawSVG: '0%' }, 
  { drawSVG: '100%', duration: Math.min(trades * 50, 3000), ease: 'power1.out' }
);

// Trade markers pulse in sequence
markers.forEach((m, i) => {
  gsap.fromTo(m, 
    { scale: 0, opacity: 1 }, 
    { scale: 1.5, opacity: 0, duration: 0.5, delay: i * 0.03, ease: 'power2.out' }
  );
});
```

### Live Counter Updates (All KPIs)
```typescript
gsap.to(element, { 
  innerText: newVal, 
  duration: 0.5, 
  ease: 'power1.out', 
  snap: { innerText: 0.01 },
  onUpdate: () => el.textContent = formatValue(el.innerText)
});
```

### Page Load Choreography (Per Page)
```typescript
// Dashboard example
const tl = gsap.timeline();
tl.from('.nav-rail', { x: -64, opacity: 0, duration: 0.5, ease: 'power2.out' })
  .from('.kpi-value', { innerText: 0, duration: 1.2, stagger: 0.08, ease: 'power2.out' }, '-=0.3')
  .from('.sparkline-path', { drawSVG: '0%', duration: 1, ease: 'power1.out' }, '-=0.8')
  .from('.trade-row', { y: 20, opacity: 0, stagger: 0.03, duration: 0.4 }, '-=0.6');
```

### Panel Transitions
```typescript
// Slideover open
gsap.from('.slideover', { x: '100%', duration: 0.35, ease: 'power2.out' });

// Modal open
gsap.from('.modal', { scale: 0.96, opacity: 0, y: 8, duration: 0.3, ease: 'power2.out' });

// Tab content cross-fade
gsap.from('.tab-panel', { opacity: 0, y: 8, duration: 0.2, ease: 'power2.out' });
```

---

## 📁 File Structure (New)

```
frontend/src/
├── components/
│   ├── ui/                    # Primitive components (Button, Input, Card, Table, Modal, etc.)
│   │   ├── Button.tsx
│   │   ├── Input.tsx
│   │   ├── Select.tsx
│   │   ├── Card.tsx
│   │   ├── Table.tsx
│   │   ├── Modal.tsx
│   │   ├── Tooltip.tsx
│   │   ├── Toast.tsx
│   │   ├── Badge.tsx
│   │   ├── KPI.tsx
│   │   ├── Avatar.tsx
│   │   ├── Toggle.tsx
│   │   ├── Dropdown.tsx
│   │   ├── Tabs.tsx
│   │   ├── Skeleton.tsx
│   │   ├── Progress.tsx
│   │   ├── Spinner.tsx
│   │   ├── NavRail.tsx
│   │   ├── Topbar.tsx
│   │   ├── WorkspaceDock.tsx
│   │   ├── BottomNav.tsx
│   │   ├── CommandPalette.tsx
│   │   ├── MarketTicker.tsx
│   │   ├── TradingModeControl.tsx
│   │   ├── EmergencyStopControl.tsx
│   │   ├── BalanceVisibility.tsx
│   │   └── index.ts
│   ├── dashboard/
│   │   ├── KPIStrip.tsx
│   │   ├── MarketMonitor.tsx
│   │   ├── AIInsightsModal.tsx
│   │   ├── TradeHistoryTable.tsx
│   │   └── ProtectionCard.tsx
│   ├── backtest/
│   │   ├── ParameterPanel.tsx
│   │   ├── EquityCurveChart.tsx
│   │   ├── DrawdownChart.tsx
│   │   ├── MonthlyHeatmap.tsx
│   │   ├── TradeMarkers.tsx
│   │   ├── ReplayControls.tsx
│   │   ├── ResultsPanel.tsx
│   │   ├── SweepHeatmap.tsx
│   │   ├── DataSourceBadges.tsx
│   │   └── AssetSwitcher.tsx
│   ├── algo/
│   │   ├── StrategyTable.tsx
│   │   ├── LiveOptionFeed.tsx
│   │   ├── StrategyBuilderModal.tsx
│   │   ├── StrategyDetailPanel.tsx
│   │   ├── CycleDetailModal.tsx
│   │   ├── PerformanceTab.tsx
│   │   ├── ActivityTab.tsx
│   │   └── EmergencyStopModal.tsx
│   ├── portfolio/
│   │   ├── OverviewTab.tsx
│   │   ├── DayDetailModal.tsx
│   │   ├── ActiveTab.tsx
│   │   ├── IntradayTimelineChart.tsx
│   │   ├── OrderTicket.tsx
│   │   ├── SLTPSummary.tsx
│   │   ├── HistoryTab.tsx
│   │   └── OrderDetailModal.tsx
│   ├── profile/
│   │   ├── APIKeysSection.tsx
│   │   ├── TradingDefaultsSection.tsx
│   │   ├── BalanceProtectionSection.tsx
│   │   ├── SMTPSection.tsx
│   │   ├── NVIDIANIMSection.tsx
│   │   ├── SecuritySection.tsx
│   │   └── AppearanceSection.tsx
│   ├── system/
│   │   ├── StatusCard.tsx
│   │   ├── ProtectionStatusCard.tsx
│   │   └── WorkerDetails.tsx
│   ├── risk/
│   │   ├── PositionRiskTable.tsx
│   │   ├── GreeksBreakdown.tsx
│   │   ├── ScenarioAnalysis.tsx
│   │   ├── ConcentrationDonut.tsx
│   │   └── StressTestSliders.tsx
│   └── gold/
│       ├── FuturesChart.tsx
│       ├── OptionsChain.tsx
│       ├── CandleBacktestTab.tsx
│       └── PaperAlgosTab.tsx
├── hooks/
│   ├── useLiveData.ts
│   ├── useLiveFeed.ts
│   ├── useKeyboardShortcuts.ts
│   ├── useKeyboardNav.ts
│   ├── useTheme.ts
│   └── useReducedMotion.ts
├── utils/
│   ├── gsap.ts
│   ├── motion.ts
│   ├── format.ts
│   └── chart.ts
├── context/
│   ├── ThemeContext.tsx
│   └── AuthContext.tsx
├── styles/
│   ├── tokens.css
│   ├── global.css
│   ├── layout.css
│   └── components.css
├── pages/
│   ├── DashboardPage.tsx
│   ├── Backtesting.tsx
│   ├── AlgoTradePage.tsx
│   ├── PortfolioPage.tsx
│   ├── ProfilePage.tsx
│   ├── SystemHealthPage.tsx
│   ├── PortfolioRiskPage.tsx
│   └── GoldPage.tsx
└── App.tsx
```

---

## ✅ Definition of Done (Per Component)

- [ ] Matches design spec in `design-system/delta-research-terminal/pages/*.md`
- [ ] Uses design tokens from `tokens.css` (no hardcoded values)
- [ ] Responsive: 375px, 768px, 1024px, 1440px
- [ ] Keyboard accessible (Tab, Arrows, Enter, Esc)
- [ ] Screen reader tested (NVDA/VoiceOver)
- [ ] Color blind safe (patterns + icons + text)
- [ ] Reduced motion respected (`prefers-reduced-motion`)
- [ ] Live data updates animated (counters, charts)
- [ ] Loading states (skeleton → content)
- [ ] Error states (inline + toast)
- [ ] Unit tests (Vitest) + E2E tests (Playwright)
- [ ] Storybook story with all variants
- [ ] TypeScript strict mode (no `any`)
- [ ] Performance: no layout thrashing, 60fps animations

---

## 🚀 Migration Strategy

### Option A: Big Bang (Recommended)
1. Create `redesign` branch from `main`
2. Implement all phases in feature branches
3. Merge to `redesign` branch
4. Visual regression testing
5. Deploy to staging
6. Stakeholder review
7. Merge to `main`

### Option B: Incremental
1. Phase 0-1: Shell + Dashboard (deploy)
2. Phase 2-3: Backtesting (deploy)
3. Phase 4-5: Algo + Portfolio (deploy)
4. Phase 6-8: Settings + System + Gold (deploy)

**Recommendation:** Option A for design consistency, Option B for risk reduction.

---

## 📊 Estimated Timeline

| Phase | Weeks | Cumulative |
|-------|-------|------------|
| 0: Foundation | 1 | 1 |
| 1: Shell & Nav | 1-2 | 2 |
| 2: Dashboard | 1 | 3 |
| 3: Backtesting | 2 | 5 |
| 4: Algo Trade | 1 | 6 |
| 5: Portfolio | 2 | 8 |
| 6: Profile | 1 | 9 |
| 7: System + Risk | 1 | 10 |
| 8: Gold | 1-2 | 12 |
| 9: Infrastructure | 1 | 13 |
| 10: Polish | 1-2 | 15 |

**Total: ~15 weeks (3-4 months) for full redesign**

---

## 🔒 Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Animation performance | Canvas for charts, GSAP for UI, `will-change`, `transform` only |
| Bundle size | Code splitting, dynamic imports, tree shaking |
| Accessibility regressions | axe-core in CI, manual testing per phase |
| Live data sync issues | TanStack Query + WebSocket, optimistic updates |
| Breaking existing functionality | Zero-func-change policy, comprehensive E2E tests |
| Design inconsistency | Design system tokens enforced by linting |

---

## 📝 Next Steps

1. **Approve this plan** — Confirm phases, timeline, approach
2. **Set up development environment** — Motion, GSAP, Storybook
3. **Create `redesign` branch** — Start Phase 0
4. **Weekly design reviews** — Compare implementation to design system
5. **Stakeholder demos** — End of each major phase

---

*Generated: 2026-12-08*  
*Design System Version: 1.0*  
*Backup: `pre-redesign-backup-20261208`*