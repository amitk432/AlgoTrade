# Portfolio Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Three Sub-Modules with Shared Header

### Sub-Module Tabs (Top)
```
[Overview]  [Active Positions]  [Trade History]
```
- **Animation:** Sliding underline indicator (200ms, power2.out)
- **Keyboard:** ←/→ to switch, content cross-fades (150ms)

---

## [Overview] Tab

### Layout
```
┌─────────────────────────────────────────────────────────────────────────────┐
│  ACCOUNT SUMMARY KPI STRIP (4 cards)                                        │
├──────────────────┬──────────────────┬──────────────────┬──────────────────┤
│  Total Balance   │  Avail Balance   │  Blocked Margin  │  Unrealized P&L  │
│  $12,345.67      │  $8,234.12       │  $2,100.00       │  +$234.56 ▲      │
└──────────────────┴──────────────────┴──────────────────┴──────────────────┘
├─────────────────────────────────────────────────────────────────────────────┤
│  PERFORMANCE CHARTS (2-column)                                              │
│  ┌─────────────────────────────┐  ┌─────────────────────────────┐           │
│  │  Balance Curve (Area)       │  │  Daily Net P&L (Bars)       │           │
│  │  Click day → Day Detail     │  │  Green/Red bars, clickable  │           │
│  └─────────────────────────────┘  └─────────────────────────────┘           │
├─────────────────────────────────────────────────────────────────────────────┤
│  DAILY LEDGER TABLE (click row → Day Detail Modal)                         │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Day Detail Modal
- **Trigger:** Click any ledger row
- **Content:** Day trades table + 1m intraday equity chart
- **Animation:** Modal enters with backdrop blur; chart draws on open

---

## [Active Positions] Tab

### Layout: Three-Pane
```
┌──────────────────┬──────────────────────────────────┬────────────────────┐
│  POSITIONS TABLE │     INTRADAY TIMELINE             │   ORDER TICKET     │
│  (400px)         │     (flex)                       │   (360px, sticky)  │
│                  │  • Portfolio Equity (Area)       │  • Product Select  │
│  • Symbol        │  • Per-Position P&L (Lines)      │  • Side/Type/Size  │
│  • Side (pill)   │  • Active Trade Spans (bars)     │  • Leverage        │
│  • Size          │  • Peak/Trough Markers           │  • Limit Price     │
│  • Entry/Mark    │  • Symbol Selector               │  • Reduce Only     │
│  • UPNL (realiz) │                                  │  • Submit        │
│  • Margin        │                                  │                    │
│  • Expiry Count  │                                  │                    │
│  • Greeks (Δ/Θ/ν)│                                  │                    │
│  • Actions       │                                  │                    │
├──────────────────┴──────────────────────────────────┴────────────────────┤
│  SL/TP SUMMARY (Exact exchange orders + calculated approximations)        │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Positions Table
- **Row Click:** Highlights position in intraday timeline (smooth scroll + pulse)
- **Realizable UPNL:** Uses best_bid/best_ask from L2 (animated counter)
- **Greeks:** Δ/Θ/ν with color coding (Δ: blue/red, Θ: green if positive, ν: purple)
- **Actions:** "1m Graph" button → scrolls timeline; "Close" → opens close modal

### Intraday Timeline Chart
- **Type:** Streaming Area Chart (Canvas, 60fps)
- **Series:** Portfolio equity (primary) + individual position P&L (toggleable)
- **Active Trade Spans:** Semi-transparent bars over equity curve showing position duration
- **Annotations:** 
  - Entry markers (▲ green)
  - Exit markers (▼ red for SL, ▼ green for TP, ◆ amber for trail, ● gray for scheduled)
  - Peak/Trough dots with labels
- **Symbol Selector:** Dropdown (All Positions + each symbol)
- **Animation:** 
  - New minute: Point slides in from right (300ms)
  - Span bars: Grow from left on position open
  - Selector change: Cross-fade series (200ms)

### Order Ticket (Sticky Right)
- **Product Selector:** Searchable dropdown (positions + all tradable)
- **Validation:** Real-time margin check, shows estimated margin impact
- **Submit Animation:** Button → spinner (scale pulse) → success checkmark → reset

---

## [Trade History] Tab

### Layout
```
┌─────────────────────────────────────────────────────────────────────────────┐
│  FILTER BAR: Date Range | Symbol | Side | Contract Type | [Orders/Fills]    │
├─────────────────────────────────────────────────────────────────────────────┤
│  ORDERS TABLE / FILLS TABLE (toggle)                                        │
│  • Virtualized, sortable, exportable                                        │
│  • Row expand → Order detail modal (fills, timeline, chart snapshot)       │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Order Detail Modal
- **Tabs:** Summary | Fills | Timeline | Chart
- **Timeline:** Vertical timeline with events (placed, modified, filled, cancelled)
- **Chart Snapshot:** Mini equity curve at order time

---

## Motion Specifications

### Portfolio Value Updates
```js
// KPI counters (same as dashboard)
gsap.to('.kpi-value', { 
  innerText: newVal, 
  duration: 0.5, 
  ease: 'power1.out', 
  snap: { innerText: 0.01 }
});

// Intraday chart new point
gsap.to(chart, { 
  // Handled by Canvas render loop at 60fps
  // New point enters from right edge
});

// Active trade span bar grow
gsap.fromTo(spanBar, 
  { scaleX: 0, transformOrigin: 'left center' }, 
  { scaleX: 1, duration: 0.5, ease: 'power2.out' }
);

// Position row highlight on chart click
gsap.to('.position-row', { 
  backgroundColor: 'rgba(34,197,94,0.2)', 
  duration: 0.2, 
  yoyo: true, 
  repeat: 1 
});
```

### Tab Transitions
```js
// Sub-module tab switch
gsap.fromTo('.tab-panel', 
  { opacity: 0, y: 8 }, 
  { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out' }
);

// Orders/Fills sub-tab switch
gsap.fromTo('.sub-tab-panel', 
  { opacity: 0, x: 16 }, 
  { opacity: 1, x: 0, duration: 0.15, ease: 'power2.out' }
);
```

### Modal/Detail Animations
```js
// Day detail modal
gsap.fromTo('.day-modal', 
  { scale: 0.96, opacity: 0 }, 
  { scale: 1, opacity: 1, duration: 0.3, ease: 'power2.out' }
);

// Order ticket submit
gsap.to('.ticket-submit', { 
  scale: 0.95, duration: 0.1, yoyo: true, repeat: 1 
});
gsap.to('.ticket-submit .spinner', { 
  rotation: 360, duration: 0.8, repeat: -1, ease: 'none' 
});
// On success:
gsap.to('.ticket-submit .spinner', { 
  opacity: 0, scale: 0, duration: 0.2 
});
gsap.to('.ticket-submit .checkmark', { 
  drawSVG: '100%', duration: 0.4, ease: 'power2.out' 
});
```

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-long-position` | `#3B82F6` | Long side badge, P&L positive |
| `--color-short-position` | `#F59E0B` | Short side badge |
| `--color-upnl-realizable` | `#22C55E` | Realizable UPNL (when > 0) |
| `--color-upnl-unrealizable` | `#EF4444` | Realizable UPNL (when < 0) |
| `--color-span-long` | `rgba(59,130,246,0.2)` | Long position span on chart |
| `--color-span-short` | `rgba(245,158,11,0.2)` | Short position span on chart |
| `--color-marker-entry` | `#3B82F6` | Entry marker |
| `--color-marker-exit-tp` | `#22C55E` | Take profit exit |
| `--color-marker-exit-sl` | `#EF4444` | Stop loss exit |
| `--color-marker-exit-trail` | `#F59E0B` | Trailing SL exit |
| `--color-marker-exit-sched` | `#94A3B8` | Scheduled exit |

---

## SL/TP Summary Card
- **Exact Orders:** Green badge "EXACT" + exchange stop/target prices
- **Calculated:** Amber badge "ESTIMATED" + L2-walk prices
- **Animation:** Cards slide up on data load (stagger 0.05s)

---

## Accessibility
- **Focus Order:** Filter bar → Table → Chart → Ticket
- **Chart Keyboard:** 
  - `←/→` Move crosshair minute by minute
  - `↑/↓` Switch highlighted series
  - `Enter` Select position → highlights table row
  - `G` Toggle grid
- **Table:** Full keyboard nav, row actions via Enter/Space
- **Live Regions:** Portfolio value (`polite`), Position alerts (`assertive`)
- **Color Blind:** Position side uses icon (↑/↓) + pill color + text