# Backtesting Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Three-Column Workspace

```
┌─────────────┬──────────────────────────────────┬─────────────────┐
│  PARAMETERS │         VISUALIZATION            │   RESULTS       │
│  (320px)    │  (flex, min 600px)               │   (360px)       │
│             │  • Equity Curve                  │   • Summary KPIs│
│  • Asset    │  • Drawdown Chart                │   • Trade Table │
│  • Strategy │  • Monthly Heatmap               │   • Export      │
│  • Filters  │  • Trade Markers                 │   • AI Review   │
│  • Run      │  • Data Source Badges            │                 │
└─────────────┴──────────────────────────────────┴─────────────────┘
```

### Asset Switcher (Top Bar)
- **Tabs:** BTC Options | Gold Options | Gold Futures
- **Animation:** Sliding indicator (150ms, power2.out)
- **Keyboard:** ←/→ to switch, Enter to confirm

---

## Component Specs

### Parameter Panel (Left)
- **Sections:** Collapsible accordions (Strategy, Risk, Filters, Advanced)
- **Animation:** Accordion height auto-animate (300ms, power2.out)
- **Validation:** Real-time inline (green check / red X icons, 200ms fade)
- **Presets:** Dropdown with saved parameter sets

### Visualization Panel (Center) — **KEY ANIMATION TARGET**

#### Equity Curve Chart
- **Type:** Streaming Area Chart (Canvas/WebGL via Lightweight Charts)
- **Data Flow Animation:** 
  - **On Run:** Path draws from left to right (duration = trades × 50ms, max 3s)
  - **Per Trade Marker:** Pulse ring at entry/exit (scale 0→1.5, opacity 1→0, 600ms)
  - **Live Replay:** "Play" button scrubs through timeline at 10× speed
- **Interactions:** 
  - Hover → vertical crosshair + tooltip (trade details)
  - Drag → pan; Scroll → zoom; Double-click → reset
  - Trade markers click → highlight row in trade table

#### Drawdown Chart (Below Equity)
- **Type:** Area chart (negative values only, red fill)
- **Animation:** Fill grows from baseline (400ms, power1.out)

#### Monthly Heatmap
- **Grid:** 12 months × years
- **Animation:** Cells fade in row by row (stagger 0.05s)
- **Hover:** Cell expands slightly (scale 1.05), shows tooltip

#### Data Source Badges (Per Trade)
- **Tags:** `ticks` (blue), `hybrid` (purple), `candles_1m` (amber), `deribit_ticks` (gray)
- **Animation:** Staggered appearance with trade markers

### Results Panel (Right)
- **Summary KPIs:** Large numbers with animated counters (same as dashboard)
- **Trade Table:** Virtualized (react-window), 50 rows visible
- **Row Actions:** Click → highlight on chart; Right-click → context menu
- **Export Buttons:** CSV, JSON, PNG (chart), PDF (report)

---

## Backtest Run Animation Sequence

```js
// 1. Parameter panel locks (disabled state, 200ms fade)
gsap.to('.param-panel input, .param-panel select', { opacity: 0.5, pointerEvents: 'none' });

// 2. Run button → loading spinner (scale 1→0.8→1, 300ms)
gsap.to('.run-btn', { scale: 0.8, duration: 0.15, yoyo: true, repeat: 1 });

// 3. Results panel shows skeleton loaders (shimmer animation)
gsap.to('.skeleton', { backgroundPosition: '200% 0', duration: 1.5, repeat: -1, ease: 'none' });

// 4. On data received: skeleton → content (staggered)
gsap.from('.result-section', { 
  opacity: 0, 
  y: 20, 
  duration: 0.4, 
  stagger: 0.06, 
  ease: 'power2.out' 
});

// 5. Equity curve draws
gsap.fromTo('.equity-path', 
  { drawSVG: '0%' }, 
  { drawSVG: '100%', duration: Math.min(trades * 50, 3000), ease: 'power1.out' }
);

// 6. Trade markers pulse in sequence
tradeMarkers.forEach((marker, i) => {
  gsap.fromTo(marker, 
    { scale: 0, opacity: 1 }, 
    { scale: 1.5, opacity: 0, duration: 0.6, delay: i * 0.05, ease: 'power2.out' }
  );
});
```

---

## Automation/Sweep View

### Parameter Grid (Heatmap)
- **Layout:** 2D grid (SL × TP or SL × Weekday Filter)
- **Cells:** Color-coded by metric (Net Return / Sharpe / Drawdown)
- **Animation:** 
  - Initial render: Cells fade in wave from top-left (stagger 0.02s, grid-aware)
  - Hover: Cell lifts (z-index, scale 1.08, shadow-lg, 150ms)
  - Click → opens detail modal with that parameter set's equity curve

### Sweep Export
- **Progress:** Animated progress ring (stroke-dashoffset)
- **Complete:** Checkmark draw animation (300ms) → download toast

---

## AI Review Modal
- **Trigger:** "AI Review" button in results panel
- **Layout:** Split — Left: AI verdict/confidence, Right: Interactive equity curve
- **Animation:** Same modal entry as dashboard; chart draws on open

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-equity-line` | `#22C55E` | Equity curve line |
| `--color-equity-fill` | `rgba(34,197,94,0.15)` | Equity area fill |
| `--color-drawdown-fill` | `rgba(239,68,68,0.15)` | Drawdown area fill |
| `--color-marker-entry` | `#3B82F6` | Entry markers |
| `--color-marker-exit-tp` | `#22C55E` | Take profit exits |
| `--color-marker-exit-sl` | `#EF4444` | Stop loss exits |
| `--color-marker-exit-trail` | `#F59E0B` | Trailing SL exits |
| `--color-marker-exit-sched` | `#94A3B8` | Scheduled exits |

---

## Motion Tokens (Backtesting Specific)

```css
:root {
  --motion-equity-draw: 2000ms;      /* Path drawing duration */
  --motion-marker-pulse: 600ms;       /* Trade marker pulse */
  --motion-heatmap-wave: 800ms;       /* Heatmap cell wave */
  --motion-skeleton-shimmer: 1500ms;  /* Skeleton loading */
  --motion-panel-reveal: 400ms;       /* Result panel sections */
}
```

---

## Accessibility
- **Chart:** Keyboard navigation (←/→ move crosshair, ↑/↓ switch series, Enter select trade)
- **Table:** Full keyboard navigation (arrows, Home/End, Ctrl+Click multi-select)
- **Live Region:** Run status announcements (`aria-live="polite"`)
- **Color Blind:** Markers use shape (▲ entry, ▼ TP, ■ SL, ◆ trail, ● sched) + color