# Risk Center Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Risk Dashboard

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  HEADER: "Portfolio Risk Center"  |  Last Calculated: 2 min ago            │
├─────────────────────────────────────────────────────────────────────────────┤
│  RISK SUMMARY KPI STRIP (5 cards)                                           │
│  ┌──────────┬──────────┬──────────┬──────────┬──────────┐                   │
│  │ Net Δ    │ Net Θ    │ Net ν    │ Max DD   │ VaR 95%  │                   │
│  │ +12.4    │ -$45.20  │ +$230    │ -8.4%    │ -$1,200  │                   │
│  └──────────┴──────────┴──────────┴──────────┴──────────┘                   │
├──────────────────────────┬──────────────────────────────────────────────────┤
│  POSITION RISK           │  PORTFOLIO RISK METRICS                          │
│  (500px)                 │  (flex)                                          │
│                          │                                                  │
│  • Symbol                │  ┌────────────────────────────────────────────┐  │
│  • Side                  │  │  GREEKS BREAKDOWN (Stacked Bars)           │  │
│  • Size                  │  │  Δ: ████████████ +12.4                     │  │
│  • Entry                 │  │  Γ: ████████████ +2.1                      │  │
│  • Mark                  │  │  Θ: ████████░░░░ -$45.20/day              │  │
│  • UPNL (Realizable)     │  │  ν: ████████████ +$230/1%                 │  │
│  • Margin                │  └────────────────────────────────────────────┘  │
│  • Δ / Θ / ν per leg     │  ┌────────────────────────────────────────────┐  │
│  • Risk % (of equity)    │  │  SCENARIO ANALYSIS                         │  │
│  • SL/TP Distance        │  │  BTC -2%:  -$2,340  |  BTC +2%:  +$1,890  │  │
│  • Days to Expiry        │  │  BTC -5%:  -$8,900  |  BTC +5%:  +$6,200  │  │
│                          │  │  IV +10%: +$1,450   |  IV -10%: -$1,320   │  │
│  [Sortable] [Filter]     │  └────────────────────────────────────────────┘  │
│                          │  ┌────────────────────────────────────────────┐  │
│                          │  │  CONCENTRATION                             │  │
│                          │  │  BTC Options: 68%  |  XAUT: 12%  | Cash: 20%│  │
│                          │  │  [Donut Chart]                             │  │
│                          │  └────────────────────────────────────────────┘  │
└──────────────────────────┴──────────────────────────────────────────────────┘
├─────────────────────────────────────────────────────────────────────────────┤
│  STRESS TEST / WHAT-IF                                                      │
│  ┌─────────────────┬─────────────────┬─────────────────┬─────────────────┐  │
│  │  BTC Spot       │  IV Change      │  Time Decay     │  Correlation    │  │
│  │  -10% to +10%   │  -50% to +50%   │  1-7 days       │  BTC/XAUT       │  │
│  │  [Slider]       │  [Slider]       │  [Slider]       │  [Input]        │  │
│  │  Result: -$X    │  Result: +$Y    │  Result: +$Z    │  Result: -$W    │  │
│  └─────────────────┴─────────────────┴─────────────────┴─────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Component Specs

### Risk Summary KPIs
- **Animation:** Counters animate on mount (800ms, power2.out, stagger 0.1s)
- **Live Updates:** Values tween (400ms, power1.out)
- **Color Coding:** 
  - Δ: Positive = blue, Negative = red
  - Θ: Negative (decay) = green (good for short), Positive = red
  - ν: Positive = purple
  - Max DD: Red if > 5%, Amber if > 2%, Green otherwise
  - VaR: Always red (loss potential)

### Position Risk Table
- **Columns:** Symbol | Side | Size | Entry | Mark | UPNL (Realizable) | Margin | Δ | Θ | ν | Risk% | SL Dist | TP Dist | DTE
- **Row Hover:** Highlights corresponding bar in Greeks breakdown
- **Sortable:** All columns
- **Filter:** By asset (BTC/XAUT), side, DTE range
- **Risk% Bar:** Mini horizontal bar (0-100% of account equity)
- **Animation:** 
  - Row enter: Staggered fade + slide (stagger 0.03s)
  - UPNL updates: Counter tween + background flash (green/red, 300ms)
  - Sort: Rows reorder with FLIP animation (300ms)

### Greeks Breakdown (Right Panel)
- **Type:** Horizontal stacked bars with value labels
- **Animation:** Bars grow from left (600ms, power2.out, stagger 0.1s)
- **Hover:** Bar highlights, shows tooltip with breakdown

### Scenario Analysis Cards
- **Layout:** 2×2 grid
- **Each Card:** Scenario label | P&L impact (large, colored) | Sparkline
- **Animation:** Cards stagger in (stagger 0.08s); values counter animate

### Concentration Donut
- **Type:** SVG donut chart with center value
- **Animation:** Segments draw in sequence (stroke-dashoffset, 800ms, stagger 0.15s)
- **Hover:** Segment pulls out (translate 8px), shows label + %

### Stress Test Sliders
- **Input:** Range sliders with dual handles (min/max) or single
- **Output:** Real-time P&L impact (large number, colored)
- **Animation:** 
  - Slider drag: Output counter updates live (no lag)
  - Sparkline: Redraws on drag end (300ms morph)

---

## Motion Specifications

```js
// KPI counters on mount
gsap.from('.risk-kpi .value', { 
  innerText: 0, duration: 1.2, ease: 'power2.out', stagger: 0.1, 
  snap: { innerText: 0.01 },
  onUpdate: function() { this.targets()[0].textContent = this.targets()[0].innerText.toFixed(2); }
});

// Greeks bars
gsap.from('.greek-bar-fill', { 
  scaleX: 0, duration: 0.8, stagger: 0.1, ease: 'power2.out', transformOrigin: 'left center' 
});

// Concentration donut segments
gsap.fromTo('.donut-segment', 
  { drawSVG: '0%' }, 
  { drawSVG: '100%', duration: 0.8, stagger: 0.15, ease: 'power2.out' }
);

// Position table rows
gsap.from('.position-row', { 
  opacity: 0, y: 12, duration: 0.3, stagger: 0.025, ease: 'power2.out' 
});

// Scenario cards
gsap.from('.scenario-card', { 
  scale: 0.95, opacity: 0, duration: 0.3, stagger: 0.06, ease: 'power2.out' 
});

// Stress test output
gsap.to('.stress-output .value', { 
  innerText: newVal, duration: 0.3, ease: 'power1.out', 
  snap: { innerText: 1 },
  onUpdate: function() { 
    const el = this.targets()[0];
    el.textContent = '$' + this.targets()[0].innerText.toLocaleString();
    el.style.color = parseFloat(el.innerText) >= 0 ? '#22C55E' : '#EF4444';
  }
});
```

### Live Updates
```js
// Greeks values update
gsap.to('.greek-value', { 
  innerText: newVal, duration: 0.5, ease: 'power1.out', 
  onUpdate: function() { /* format with sign */ }
});

// Position UPNL flash
gsap.fromTo('.position-row .upnl', 
  { backgroundColor: pnl >= 0 ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)' }, 
  { backgroundColor: 'transparent', duration: 0.5, ease: 'power1.out' }
);
```

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-delta-positive` | `#3B82F6` | Positive delta |
| `--color-delta-negative` | `#EF4444` | Negative delta |
| `--color-theta-positive` | `#EF4444` | Positive theta (bad for short) |
| `--color-theta-negative` | `#22C55E` | Negative theta (good for short) |
| `--color-vega` | `#A855F7` | Vega |
| `--color-var` | `#EF4444` | VaR (always loss) |
| `--color-concentration-btc` | `#3B82F6` | BTC segment |
| `--color-concentration-xaut` | `#F59E0B` | XAUT segment |
| `--color-concentration-cash` | `#22C55E` | Cash segment |

---

## Accessibility
- **Table:** Full keyboard navigation, sortable headers announced
- **Charts:** 
  - Donut: Keyboard focus on segments (←/→ navigate, Enter selects)
  - Sliders: Arrow keys adjust, Home/End min/max, announced on change
  - Scenario cards: Focusable, announced on hover/focus
- **Live Regions:** 
  - KPI values `aria-live="polite"`
  - Stress test output `aria-live="assertive"`
- **Color Blind:** All metrics use sign (+/−) + icon + color
- **Reduced Motion:** Instant value updates, no bar growth animations