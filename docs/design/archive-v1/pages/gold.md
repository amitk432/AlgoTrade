# Gold (XAUT) Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Gold Workspace

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  TABS: [Market Data] [Candle Backtest] [Paper Algos]                       │
├─────────────────────────────────────────────────────────────────────────────┤
│  [MARKET DATA TAB]                                                          │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │  XAUT SPOT + FUTURES KPI STRIP                                          │ │
│  │  Spot: $2,456.78  |  Futures Mark: $2,458.12  |  Basis: +$1.34  |  24h │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
│  ┌──────────────────────────┬──────────────────────────────────────────────┐ │
│  │  FUTURES CHART           │  OPTIONS CHAIN (Daily Expiry)                │ │
│  │  (Candlestick, 1m/5m/1h) │  • Strikes | CE Bid/Ask | CE Mark | CE IV   │ │
│  │  • Volume bars           │  • Strike | PE IV | PE Mark | PE Bid/Ask     │ │
│  │  • Funding rate overlay  │  • ATM Row Highlighted                       │ │
│  │  • Drawings (user)       │  • [Test Straddle] [Paper Algo]              │ │
│  └──────────────────────────┴──────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────────────────────┤
│  [CANDLE BACKTEST TAB]                                                      │
│  ┌──────────────────┬──────────────────────────────────┬──────────────────┐ │
│  │  STRATEGY FORM   │  EQUITY CURVE                    │  RESULTS         │ │
│  │  (320px)         │  (flex)                          │  (360px)         │ │
│  │                  │  • Net Equity (Area)             │  • KPIs          │ │
│  │  • Template      │  • Drawdown (Area, red)          │  • Trade Log     │ │
│  │  • Direction     │  • Trade Markers                 │  • Export        │ │
│  │  • Entry/Exit    │  • [Play Replay]                 │  • AI Review     │ │
│  │  • Risk Mgmt     │                                  │                  │ │
│  │  • Costs         │                                  │                  │ │
│  │  • Sizing        │                                  │                  │ │
│  │  [Run Backtest]  │                                  │                  │ │
│  └──────────────────┴──────────────────────────────────┴──────────────────┘ │
├─────────────────────────────────────────────────────────────────────────────┤
│  [PAPER ALGOS TAB]                                                          │
│  • List of paper algo drafts (from backtest or manual)                     │
│  • Enable/Disable toggle                                                    │
│  • Live simulation on public data (no orders)                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Component Specs

### Market Data Tab

#### Futures Chart
- **Type:** Candlestick (Lightweight Charts, Canvas)
- **Timeframes:** 1m / 5m / 15m / 1h / 1D (segmented control)
- **Overlays:** 
  - Volume (bottom pane, 30% height)
  - Funding Rate (line, right axis, 4h intervals)
  - VWAP (optional)
- **Drawing Tools:** Trend lines, horizontal levels, fib retracement
- **Animation:** 
  - New candle: Slides in from right (300ms)
  - Timeframe change: Cross-fade + morph (400ms)
  - Drawing: Real-time preview, commit on mouseup

#### Options Chain
- **Layout:** Single table, strikes centered, CE left / PE right
- **ATM Row:** Highlighted (`background: rgba(34,197,94,0.1)`, left border)
- **Columns:** CE Bid/Ask | CE Mark | CE IV | Strike | PE IV | PE Mark | PE Bid/Ask
- **Animation:** 
  - Rows stagger in (stagger 0.02s)
  - Price updates: Background flash (200ms)
  - IV changes: Counter tween (300ms)

### Candle Backtest Tab

#### Strategy Form (Left)
- **Templates Dropdown:** Pre-built (Trend Follow, Mean Reversion, Breakout, Custom)
- **Sections:** 
  - Direction (Long / Short / Both)
  - Entry (Time, Signal, Confirmation TF)
  - Exit (SL/TP: %/Points/ATR, Trailing, Breakeven, Max Hold, Session Flat)
  - Risk (Sizing: Fixed/Notional%/Risk%, Leverage, Margin Mode, Costs)
- **Live Preview:** Mini equity chart updates on parameter change (debounced 500ms)

#### Equity Curve (Center)
- **Chart:** Area (equity) + Area (drawdown, red, bottom)
- **Trade Markers:** ▲ Entry | ▼ TP (green) | ▼ SL (red) | ◆ Trail (amber) | ● MaxHold (gray)
- **Replay Controls:** Play/Pause | Speed (1×/5×/10×/50×) | Scrubber
- **Animation:** 
  - Run: Path draws (duration = bars × 10ms, max 3s)
  - Markers: Pulse in sequence (stagger 0.03s)
  - Replay: Scrubber moves, markers highlight at current time

#### Results Panel (Right)
- **KPIs:** Net P&L | Return % | Max DD | Sharpe | Win Rate | Profit Factor | Trades | Avg Hold
- **Trade Table:** Virtualized, sortable (Time, Direction, Entry, Exit, P&L, Reason, Bars Held)
- **Export:** CSV, JSON, PNG (chart), PDF (report)
- **AI Review:** Button → Modal with AI analysis

### Paper Algos Tab
- **List Items:** Name | Template | Status (Running/Paused) | Net P&L | Uptime | Actions
- **Actions:** Enable/Disable | View Live | Edit | Delete
- **Live View Modal:** Real-time equity chart + simulated positions + order log

---

## Motion Specifications

```js
// Futures chart new candle
// Handled by Lightweight Charts at 60fps
// New candle slides in: x: width → 0, duration: 300ms, ease: 'power1.out'

// Options chain price update
gsap.fromTo('.chain-cell.price', 
  { backgroundColor: 'rgba(34,197,94,0.2)' }, 
  { backgroundColor: 'transparent', duration: 0.2, ease: 'power1.out' }
);

// Backtest equity curve draw
gsap.fromTo('.equity-path', 
  { drawSVG: '0%' }, 
  { drawSVG: '100%', duration: Math.min(bars * 10, 3000), ease: 'power1.out' }
);

// Trade markers pulse
markers.forEach((m, i) => {
  gsap.fromTo(m, 
    { scale: 0, opacity: 1 }, 
    { scale: 1.5, opacity: 0, duration: 0.5, delay: i * 0.03, ease: 'power2.out' }
  );
});

// Replay scrubber
gsap.to('.scrubber', { 
  x: percent * width, duration: 0.1, ease: 'none' 
});

// Results KPIs
gsap.from('.result-kpi .value', { 
  innerText: 0, duration: 1, ease: 'power2.out', stagger: 0.08, 
  snap: { innerText: 0.01 }
});

// Paper algo status toggle
gsap.to('.algo-status', { 
  scale: 1.2, duration: 0.15, yoyo: true, repeat: 1, ease: 'power2.out' 
});
```

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-gold-primary` | `#F59E0B` | Gold accent (XAUT) |
| `--color-gold-light` | `#FCD34D` | Gold highlight |
| `--color-gold-dark` | `#B45309` | Gold dark |
| `--color-funding-positive` | `#22C55E` | Positive funding (long pays) |
| `--color-funding-negative` | `#EF4444` | Negative funding (short pays) |
| `--color-basis-positive` | `#22C55E` | Positive basis (futures > spot) |
| `--color-basis-negative` | `#EF4444` | Negative basis |
| `--color-template-trend` | `#3B82F6` | Trend template badge |
| `--color-template-meanrev` | `#A855F7` | Mean reversion badge |
| `--color-template-breakout` | `#F59E0B` | Breakout badge |

---

## Accessibility
- **Chart Keyboard:** 
  - `←/→` Navigate candles
  - `↑/↓` Switch timeframe
  - `G` Toggle grid
  - `V` Toggle volume
  - `F` Toggle funding
- **Options Chain:** Table keyboard nav, ATM row announced
- **Backtest Replay:** 
  - `Space` Play/Pause
  - `←/→` Step frame
  - `Shift+←/→` Fast scrub
  - `R` Restart
- **Forms:** Labels, validation, error announcements
- **Color Blind:** 
  - Candlesticks: Filled (bearish) vs Hollow (bullish) + color
  - Markers: Shape + color
  - Funding: Sign + color