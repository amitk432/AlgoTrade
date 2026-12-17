# Dashboard Page Design Override

> **Extends:** MASTER.md — Only differences are listed below. All other rules from Master apply.

---

## Page-Specific Layout

**Pattern:** App Shell — Three-Pane Dashboard
- **Left:** Collapsible Navigation Rail (64px collapsed / 240px expanded)
- **Center:** Primary Content — KPI Strip → Market Monitor → AI Insights → Trade History
- **Right:** Live Feed Panel — Option Chain / Straddle Preview / Protection Status (collapsible, 320px)

### Responsive Breakpoints
- `< 640px`: Single column, bottom nav, right panel becomes bottom sheet
- `640–1024px`: Two column (nav + content), right panel as drawer
- `> 1024px`: Three column layout

---

## Component Overrides

### KPI Strip (Top of Center Pane)
```
┌─────────────────────────────────────────────────────────────────┐
│  Wallet Balance    │  Avail Margin   │  Blocked Margin  │  UPNL │
│  $12,345.67        │  $8,234.12      │  $2,100.00       │  +$234│
├─────────────────────────────────────────────────────────────────┤
│  Realized Net P&L  │  Win Rate       │  Algo Engine     │  Prot │
│  +$1,234.56        │  68.4%          │  3/5 Active      │  Armed│
└─────────────────────────────────────────────────────────────────┘
```
- **Animation:** Staggered counter entrance (300ms, power2.out, stagger 0.08s)
- **Data Flow:** Numbers animate from 0 → value on mount; live updates use `gsap.to` with `duration: 0.6, ease: "power1.out"`
- **Reduced Motion:** Instant final values

### Market Monitor Card (BTC Sideways)
- **Visual:** Mini sparkline (streaming area chart) + ATM straddle price pill
- **Sideways Indicator:** Pill badge — Green "SIDEWAYS" / Amber "TRENDING"
- **Animation:** Sparkline uses Canvas with 60fps render; new points slide in from right (300ms)

### AI Insights Modal
- **Trigger:** Floating action button (bottom-right) + ⌘K palette
- **Layout:** Split view — Left: Analysis sections, Right: P&L matrix chart
- **Animation:** Modal enters with `scale: 0.95 → 1, opacity: 0 → 1, duration: 0.3, ease: "power2.out"`
- **Content Sections:** Active Trade Decisions, Growth Plan, Mistakes, Strategy Recommendations, Next Steps

### Trade History Table
- **Density:** Compact (8px row padding)
- **Sortable Columns:** Date, Symbol, Side, Size, Gross, Fees, Net
- **Row Animation:** Staggered fade-in on load (stagger 0.03s)
- **Live Updates:** New rows slide down from top (200ms), highlight pulse (green/red flash 1s)

---

## Color Semantic Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-pnl-positive` | `#22C55E` | Positive P&L, gains, long positions |
| `--color-pnl-negative` | `#EF4444` | Negative P&L, losses, short positions |
| `--color-pnl-neutral` | `#94A3B8` | Zero/flat P&L |
| `--color-protection-armed` | `#22C55E` | Protection active badge |
| `--color-protection-triggered` | `#EF4444` | Protection triggered alert |
| `--color-sideways-favorable` | `#22C55E` | Sideways market indicator |
| `--color-sideways-unfavorable` | `#F59E0B` | Trending market warning |

---

## Motion Specifications

### Page Load Choreography
```js
// 1. Nav rail enters (left)
gsap.from('.nav-rail', { x: -64, opacity: 0, duration: 0.5, ease: 'power2.out' });

// 2. KPI strip counters (staggered)
gsap.from('.kpi-value', { 
  innerText: 0, 
  duration: 1.2, 
  ease: 'power2.out', 
  stagger: 0.08,
  snap: { innerText: 1 }
});

// 3. Market monitor sparkline
gsap.from('.sparkline-path', { 
  drawSVG: '0%', 
  duration: 1, 
  ease: 'power1.out', 
  delay: 0.3 
});

// 4. Trade history rows
gsap.from('.trade-row', { 
  y: 20, 
  opacity: 0, 
  duration: 0.4, 
  stagger: 0.03, 
  ease: 'power2.out',
  delay: 0.4
});
```

### Live Data Updates
- **KPI Values:** `gsap.to(el, { innerText: newVal, duration: 0.6, ease: "power1.out", snap: { innerText: 0.01 } })`
- **Sparkline:** Canvas-based, new point slides in, old points slide left
- **Table Rows:** New row `opacity: 0, y: -20 → opacity: 1, y: 0` (200ms); updated cell flashes background (300ms)
- **Protection Status:** Pulse animation when armed (`box-shadow: 0 0 0 4px rgba(34,197,94,0.4)` pulsing 2s)

### Reduced Motion
- All non-essential animations disabled via `prefers-reduced-motion: reduce`
- Live data updates instant (no tween)
- Modal/drawer open/close instant
- Sparkline renders full history instantly

---

## Accessibility
- **Focus Order:** Nav → KPI Strip → Market Monitor → AI Button → Trade History → Right Panel
- **ARIA Live Regions:** KPI values (`aria-live="polite"`), Protection status (`aria-live="assertive"`)
- **Keyboard Shortcuts:** ⌘K (palette), ⌘/ (search), G+D (dashboard), G+T (trade), G+P (portfolio)
- **Color Blind Safe:** P&L uses both color + sign (+/−) + icon (▲/▼)

---

## Data Density (Density 8/10)
- Row height: 36px (compact)
- KPI card padding: 12px
- Card gaps: 12px
- Font size: 13px body, 11px labels, 18px values