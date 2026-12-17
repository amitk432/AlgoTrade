# Algo Trade Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Trading Desk

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  TOP BAR: Asset Tabs [All | BTC | Gold] | Active Count | New Algo | AI Coach │
├──────────────────┬─────────────────────────────────────┬────────────────────┤
│  STRATEGY LIST   │        LIVE OPTION FEED             │   PERFORMANCE      │
│  (350px)         │        (flex)                       │   PANEL (320px)    │
│                  │  • Spot + ATM Straddle              │  • Equity Chart    │
│  • Search/Filter │  • Option Chain (toggle)            │  • KPIs            │
│  • Table Rows    │  • Greeks Table                     │  • Cycle History   │
│  • Row Actions   │                                     │                    │
├──────────────────┴─────────────────────────────────────┴────────────────────┤
│  BOTTOM TABS: [Strategies] [Performance] [Activity]                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Strategy Builder Modal (Full-Screen on Mobile, 800px Centered on Desktop)
- **Sections:** Asset & Identity → Schedule → Sizing & Leverage → Risk & Trailing SL
- **Animation:** Modal enters `scale: 0.96 → 1, opacity: 0 → 1, duration: 0.35, ease: "power2.out"`
- **Step Progress:** Top stepper with animated line fill

---

## Component Specs

### Strategy Table (Left Panel)
- **Columns:** Name | Mode | Status | Window | Size | Net P&L | Activity
- **Row Hover:** Highlight row + show action icons (Edit, Toggle, Evaluate, Delete)
- **Row Click:** Opens Strategy Detail Panel (right side, slides in 300ms)
- **Drag to Reorder:** Sortable rows (GSAP Draggable), auto-save order

#### Status Badges
| Status | Color | Animation |
|--------|-------|-----------|
| `waiting_window` | Muted | Pulse dot (2s, infinite) |
| `monitoring` | Blue | Rotating spinner (1s, linear) |
| `entered_today` | Green | Checkmark draw (300ms) |
| `skipped_not_sideways` | Amber | — |
| `blocked_trading_disabled` | Red (muted) | — |
| `error` | Red | Shake (100ms, 3×) |
| `paused` | Gray | — |

### Live Option Feed (Center)
#### Spot + ATM Straddle KPIs
```
┌─────────────┬─────────────┬─────────────┬─────────────┐
│ BTC Spot    │ ATM Strike  │ Straddle    │ Settlement  │
│ $97,234.56  │ $97,250     │ $1,234.56   │ 17:30 IST   │
└─────────────┴─────────────┴─────────────┴─────────────┘
```
- **Animation:** Values animate on update (300ms, power1.out, snap to 2 decimals)
- **Spot Sparkline:** Mini streaming chart (60fps Canvas, 60s window)

#### Option Chain Table (Collapsible)
- **Columns:** CE Bid/Ask | CE Mark | CE IV | Strike | PE IV | PE Mark | PE Bid/Ask
- **ATM Row:** Highlighted (background `rgba(34,197,94,0.1)`, left border 3px `--color-accent`)
- **Animation:** Rows stagger in on expand (stagger 0.02s); price updates flash background (200ms)

### Performance Panel (Right)
- **Equity Chart:** Mini area chart per strategy (click → full view in bottom tab)
- **KPIs:** Total Cycles | Win Rate | Net P&L | Risk Guard Status
- **Animation:** Counter animation on data refresh

---

## Bottom Tabs Content

### [Strategies] Tab (Default)
- Shows strategy table + live feed + performance panel (as above)

### [Performance] Tab
- **Full-Width Equity Chart:** All strategies combined or filtered by selector
- **Chart Controls:** Time range (1W/1M/3M/All), Metric (Equity/P&L/Drawdown)
- **Strategy Selector:** Multi-select chips (animated checkmark)
- **Animation:** Chart redraws with morphing paths (500ms, power2.inOut)

### [Activity] Tab
- **Execution Log Table:** Timestamp | Algo | Event | Mode | Spot | P&L | Details
- **Filters:** Date range, Algo, Event type, Mode
- **Row Expand:** Click → shows order details + chart snapshot at that moment
- **Animation:** Row expand height auto-animate (300ms, power2.out)

---

## Strategy Detail Panel (Right Slide-Over)

```
┌────────────────────────────────────────┐
│  Strategy Name              [×] [AI]   │
├────────────────────────────────────────┤
│  PARAMETERS (editable inline)          │
│  • Asset: BTC ▼    • Mode: Live ▼      │
│  • Expiry: Daily ▼  • Entry: 21:30 IST │
│  • Lots: 100        • Leverage: 50x    │
│  • SL: 50 USD (%)   • TP: 50 USD (%)   │
│  • Trail: On | Act: $20 | Off: $10     │
│  • Breakeven: Off                      │
├────────────────────────────────────────┤
│  EQUITY CHART (full height)            │
│  [1W] [1M] [3M] [All]  Metric ▼        │
├────────────────────────────────────────┤
│  CYCLES TABLE                          │
│  Date | Status | P&L | Return | Reason │
├────────────────────────────────────────┤
│  LOGS                                  │
│  Time | Event | Spot | P&L | Details  │
└────────────────────────────────────────┘
```
- **Entry Animation:** Slide from right (`x: 320 → 0, duration: 0.35, ease: "power2.out"`)
- **Exit Animation:** Slide to right (`x: 0 → 320, duration: 0.25, ease: "power2.in"`)
- **Inline Edit:** Field highlights on focus, saves on blur (debounced 500ms)

---

## Cycle Detail Modal (From Cycle Row Click)
- **Layout:** Two-column — Left: P&L Statement, Right: Equity curve + Trade markers
- **P&L Statement:** Entry/Exit prices, Premium decay, Fees, Net, Spot trajectory
- **Animation:** Same modal entry; chart draws on open

---

## Emergency Stop
- **Location:** Top bar (always visible) + Keyboard shortcut (⌘+Shift+E)
- **Confirmation Modal:** Red theme, type "STOP" to confirm
- **Animation:** 
  - Button pulse when algos active (2s infinite)
  - Modal: `scale: 0.9 → 1, background: transparent → rgba(0,0,0,0.6)`
  - On confirm: All strategy status badges → `exit_failed` with shake animation

---

## Motion Specifications

### Live Data Updates
```js
// Spot/Straddle values
gsap.to('.kpi-value', { 
  innerText: newVal, 
  duration: 0.4, 
  ease: 'power1.out', 
  snap: { innerText: 0.01 },
  onUpdate: () => el.classList.add('updating'),
  onComplete: () => el.classList.remove('updating')
});

// Option chain price cells
gsap.fromTo(cell, 
  { backgroundColor: 'rgba(34,197,94,0.3)' }, 
  { backgroundColor: 'transparent', duration: 0.3, ease: 'power1.out' }
);

// Strategy status badge change
gsap.fromTo(badge, 
  { scale: 1 }, 
  { scale: 1.2, duration: 0.15, yoyo: true, repeat: 1, ease: 'power2.out' }
);
```

### Panel Transitions
```js
// Strategy detail panel open
gsap.fromTo('.detail-panel', 
  { x: '100%', opacity: 0 }, 
  { x: 0, opacity: 1, duration: 0.35, ease: 'power2.out' }
);

// Bottom tab switch
gsap.fromTo('.tab-content', 
  { opacity: 0, y: 16 }, 
  { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' }
);
```

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-mode-live` | `#EF4444` | Live mode badge |
| `--color-mode-paper` | `#3B82F6` | Paper mode badge |
| `--color-status-monitoring` | `#3B82F6` | Monitoring status |
| `--color-status-waiting` | `#94A3B8` | Waiting window |
| `--color-status-entered` | `#22C55E` | Entered today |
| `--color-status-error` | `#EF4444` | Error |
| `--color-atm-row` | `rgba(34,197,94,0.1)` | ATM option chain row bg |
| `--color-atm-border` | `#22C55E` | ATM row left border |

---

## Accessibility
- **Focus Trap:** Modal/panel traps focus; Escape closes
- **Keyboard:** 
  - `⌘+N` New Strategy
  - `⌘+E` Evaluate selected
  - `⌘+Shift+E` Emergency Stop
  - Arrow keys navigate table rows
  - `Enter` opens detail panel
- **Live Regions:** Status changes announced (`aria-live="polite"`)
- **Color Blind:** Status uses icon + text + color