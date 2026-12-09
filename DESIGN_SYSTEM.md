# Delta Research Terminal - Design System Documentation

> **Version:** 1.0  
> **Date:** December 2025  
> **Status:** Production Ready  
> **Branch:** `redesign`

---

## 🎨 Design Philosophy

**Core Principle:** "Professional Trading Terminal — Dark Mode First"  
**Personality:** Precise, data-dense, responsive, trustworthy  
**Differentiator:** Living data animations (counters, charts, live feeds) + GSAP choreography

---

## 🎨 Color System

### Primitive Colors (Design Tokens)

| Role | Hex | CSS Variable | Usage |
|------|-----|--------------|-------|
| **Primary** | `#0F172A` | `--color-primary` | Primary backgrounds, headers |
| **On Primary** | `#FFFFFF` | `--color-on-primary` | Text on primary |
| **Secondary** | `#1E293B` | `--color-secondary` | Secondary surfaces |
| **On Secondary** | `#FFFFFF` | `--color-on-secondary` | Text on secondary |
| **Accent (Profit)** | `#22C55E` | `--color-accent` | Primary actions, gains, positive P&L |
| **On Accent** | `#0F172A` | `--color-on-accent` | Text on accent |
| **Background** | `#020617` | `--color-background` | Main app background (OLED dark) |
| **Foreground** | `#F8FAFC` | `--color-foreground` | Primary text |
| **Card** | `#0E1223` | `--color-card` | Card backgrounds |
| **Card Foreground** | `#F8FAFC` | `--color-card-foreground` | Text on cards |
| **Muted** | `#1A1E2F` | `--color-muted` | Subtle backgrounds, borders |
| **Muted Foreground** | `#94A3B8` | `--color-muted-foreground` | Secondary text, labels |
| **Border** | `#334155` | `--color-border` | Borders, dividers |
| **Destructive (Loss)** | `#EF4444` | `--color-destructive` | Errors, losses, danger actions |
| **On Destructive** | `#000000` | `--color-on-destructive` | Text on destructive |
| **Ring/Focus** | `#FFFFFF` | `--color-ring` | Focus rings |

### Semantic Trading Colors

| Role | Hex | CSS Variable | Usage |
|------|-----|--------------|-------|
| **PNL Positive** | `#22C55E` | `--color-pnl-positive` | Gains, long positions |
| **PNL Negative** | `#EF4444` | `--color-pnl-negative` | Losses, short positions |
| **PNL Neutral** | `#94A3B8` | `--color-pnl-neutral` | Flat/zero P&L |
| **Long Position** | `#3B82F6` | `--color-long` | Long side indicators |
| **Short Position** | `#F59E0B` | `--color-short` | Short side indicators |
| **Delta** | `#3B82F6` | `--color-delta` | Delta Greeks |
| **Gamma** | `#A855F7` | `--color-gamma` | Gamma Greeks |
| **Theta** | `#22C55E` | `--color-theta` | Theta Greeks (positive = good for short) |
| **Vega** | `#A855F7` | `--color-vega` | Vega Greeks |
| **VaR** | `#EF4444` | `--color-var` | Value at Risk (always loss) |
| **Max DD OK** | `#22C55E` | `--color-max-dd-ok` | Drawdown within limits |
| **Max DD Warn** | `#F59E0B` | `--color-max-dd-warn` | Drawdown approaching limit |
| **Max DD Danger** | `#EF4444` | `--color-max-dd-danger` | Drawdown exceeded |
| **Armed** | `#22C55E` | `--color-armed` | Protection armed |
| **Triggered** | `#EF4444` | `--color-triggered` | Protection triggered |
| **Monitoring** | `#3B82F6` | `--color-monitoring` | Active monitoring |
| **Waiting** | `#94A3B8` | `--color-waiting` | Waiting state |
| **Error** | `#EF4444` | `--color-error` | Error states |
| **Gold** | `#F59E0B` | `--color-gold` | Gold/XAUT assets |

### Data Source Colors

| Role | Hex | CSS Variable | Usage |
|------|-----|--------------|-------|
| **Ticks** | `#3B82F6` | `--color-source-ticks` | Real tick data |
| **Hybrid** | `#A855F7` | `--color-source-hybrid` | Tick + candle hybrid |
| **Candles** | `#F59E0B` | `--color-source-candles` | 1m candle data |
| **Deribit** | `#64748B` | `--color-source-deribit` | Deribit historical data |

### Exit Reason Colors

| Reason | Hex | CSS Variable |
|--------|-----|--------------|
| Take Profit | `#22C55E` | `--color-exit-tp` |
| Stop Loss | `#EF4444` | `--color-exit-sl` |
| Trailing SL | `#F59E0B` | `--color-exit-trail` |
| Scheduled | `#94A3B8` | `--color-exit-sched` |
| Breakeven | `#A855F7` | `--color-exit-be` |

---

## 📝 Typography

### Font Families

| Role | Font | CSS Variable | Weights |
|------|------|--------------|---------|
| **Heading** | `Fira Code` | `--font-heading` | 400, 500, 600, 700 |
| **Body** | `Fira Sans` | `--font-body` | 300, 400, 500, 600, 700 |

### Type Scale

| Size | Rem | Px | Usage |
|------|-----|-----|-------|
| `xs` | `0.625rem` | 10px | Labels, captions |
| `sm` | `0.75rem` | 12px | Secondary text, badges |
| `base` | `0.8125rem` | 13px | Body text, inputs |
| `lg` | `0.875rem` | 14px | Headings, emphasis |
| `xl` | `1rem` | 16px | H1, large numbers |
| `2xl` | `1.125rem` | 18px | H2 |
| `3xl` | `1.5rem` | 24px | Hero numbers |

### Typographic Rules

- **Line Height:** 1.5 (body), 1.2 (headings)
- **Tabular Numbers:** All numeric data uses `font-variant-numeric: tabular-nums`
- **Monospace:** Instrument symbols, IDs, prices use `Fira Code`
- **No ALL CAPS** for labels (use sentence case)
- **No single-word highlighting** in headlines

---

## 📐 Spacing System (Density 8/10 - Dense Dashboard)

| Token | Value | Rem | Usage |
|-------|-------|-----|-------|
| `--space-xs` | 2px | 0.125rem | Tight gaps, icon gaps |
| `--space-sm` | 4px | 0.25rem | Inline spacing |
| `--space-md` | 8px | 0.5rem | Standard padding |
| `--space-lg` | 12px | 0.75rem | Section padding |
| `--space-xl` | 16px | 1rem | Large gaps |
| `--space-2xl` | 24px | 1.5rem | Section margins |
| `--space-3xl` | 32px | 2rem | Hero padding |

---

## 🌊 Motion System (Standard - 7/10)

### Motion Tokens

| Token | Value | Usage |
|-------|-------|-------|
| `--motion-instant` | 0ms | Reduced motion |
| `--motion-fast` | 150ms | Micro-interactions |
| `--motion-normal` | 250ms | Standard transitions |
| `--motion-slow` | 350ms | Panel slides |
| `--motion-slower` | 500ms | Page transitions |
| `--motion-page` | 400ms | Page load choreography |
| `--motion-equity-draw` | 2000ms | Equity curve path drawing |
| `--motion-marker-pulse` | 600ms | Trade marker pulses |
| `--motion-counter` | 800ms | Live counter animations |
| `--motion-skeleton` | 1500ms | Skeleton shimmer |

### Easing Curves

| Name | Curve | Usage |
|------|-------|-------|
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | Exit animations |
| `--ease-out` | `cubic-bezier(0, 0, 0.2, 1)` | Enter animations |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | Standard |
| `--ease-back` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | Staggered entrances |
| `--ease-spring` | `cubic-bezier(0.175, 0.885, 0.32, 1.275)` | Bouncy feedback |

### Animation Patterns

#### Page Load Choreography
```js
// Dashboard example
tl.from('.nav-rail', { x: -64, opacity: 0, duration: 0.5, ease: 'power2.out' })
  .from('.kpi-value', { innerText: 0, duration: 1.2, stagger: 0.08, ease: 'power2.out' }, '-=0.3')
  .from('.sparkline-path', { drawSVG: '0%', duration: 1, ease: 'power1.out' }, '-=0.8')
  .from('.trade-row', { y: 20, opacity: 0, stagger: 0.03, duration: 0.4 }, '-=0.6');
```

#### Live Counter Updates
```js
gsap.to(element, { 
  innerText: newVal, 
  duration: 0.5, 
  ease: 'power1.out', 
  snap: { innerText: 0.01 }
});
```

#### Trade Marker Pulse Sequence
```js
markers.forEach((m, i) => {
  gsap.fromTo(m, 
    { scale: 0, opacity: 1 }, 
    { scale: 1.5, opacity: 0, duration: 0.5, delay: i * 0.03, ease: 'power2.out' }
  );
});
```

#### Panel Transitions
```js
// Slideover open
gsap.from('.slideover', { x: '100%', duration: 0.35, ease: 'power2.out' });

// Modal open
gsap.from('.modal', { scale: 0.96, opacity: 0, y: 8, duration: 0.3, ease: 'power2.out' });

// Tab content cross-fade
gsap.from('.tab-panel', { opacity: 0, y: 8, duration: 0.2, ease: 'power2.out' });
```

#### Live Data Updates
```js
// KPI counters
gsap.to('.kpi-value', { 
  innerText: newVal, 
  duration: 0.5, 
  ease: 'power1.out', 
  snap: { innerText: 0.01 },
  onUpdate: () => el.textContent = formatValue(el.innerText)
});

// Flash highlight (for updates)
gsap.fromTo(element, 
  { backgroundColor: 'rgba(34,197,94,0.2)' }, 
  { backgroundColor: 'transparent', duration: 0.5, ease: 'power1.out' }
);
```

#### Reduced Motion Guard
```js
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animateIfAllowed(animationFn, fallbackFn) {
  if (prefersReducedMotion()) {
    return fallbackFn ? Promise.resolve(fallbackFn()) : Promise.resolve();
  }
  return animationFn();
}
```

---

## 🧩 Component Library

### 1. Button
**Variants:** Primary, Secondary, Ghost, Danger, Success  
**Sizes:** sm (32px), md (40px), lg (48px)  
**States:** Default, Hover, Active, Disabled, Loading

### 2. Input / Select / Textarea
**States:** Default, Focus, Error, Success, Disabled  
**Features:** Label, Hint, Error message, Left/Right icons, Password toggle

### 3. Card
**Variants:** Default, Compact, Chart, Interactive, KPI  
**Padding:** none, sm (12px), md (20px), lg (24px)

### 4. Modal / Slideover
**Sizes:** sm (384px), md (560px), lg (896px), xl (1024px), full (95vw)  
**Animation:** Scale (0.96→1) + Fade, Slide-in-right

### 5. Table (Virtualized)
**Features:** Sortable, Virtualized (react-window), Row selection, Sticky header  
**Row Height:** 44px (compact), 48px (comfortable)

### 6. Badge / StatusBadge
**Variants:** Success, Warning, Error, Info, Neutral  
**Sizes:** sm, md, lg  
**Features:** Pulse animation, Dot indicator

### 7. Avatar
**Sizes:** sm (32px), md (40px), lg (48px), xl (64px)  
**Status:** Online, Offline, Busy, Away

### 8. Toggle Switch
**Sizes:** sm (20px), md (24px), lg (28px)

### 8. DropdownMenu
**Align:** left, right  
**Features:** Searchable, Keyboard navigation, Dividers, Danger items

### 9. Tabs
**Variants:** Default, Segmented, Pills  
**Features:** Icons, Counts, Disabled state, Keyboard nav

### 10. Skeleton
**Variants:** text, circular, rectangular, card, chart, table-row, kpi  
**Animations:** pulse, wave, none

### 11. Progress / CircularProgress
**Sizes:** sm (4px/24px), md (8px/48px), lg (12px/80px)  
**Variants:** default, success, warning, error

### 11. Spinner
**Sizes:** sm (16px), md (24px), lg (40px)  
**Variants:** default, primary, inverse

### 12. Tooltip
**Positions:** top, bottom, left, right  
**Delay:** 200ms default

---

## 📱 Layout System

### App Shell
```
┌─────────────────────────────────────────────────────────────┐
│ Topbar (56px)                                               │
├──────────┬──────────────────────────────────────────────────┤
│ NavRail  │ Main Content                                     │
│ (64/240px)│                                                  │
│          │                                                  │
└──────────┴──────────────────────────────────────────────────┘
```

### Breakpoints
| Size | Width | Columns |
|------|-------|---------|
| Mobile | < 640px | 1 |
| Tablet | 640-1024px | 2 |
| Desktop | 1024-1440px | 3-4 |
| Wide | > 1440px | 4+ |

### Container
- **Max Width:** 1400px
- **Gutter:** 16px (1rem) / 28px (1.75rem) on wide
- **Padding:** 20px (1.25rem) / 16px (1rem) mobile

---

## 🧭 Navigation

### NavRail (Desktop)
- **Collapsed:** 64px (icons only)
- **Expanded:** 240px (icons + labels)
- **Mobile:** Drawer (280px, slide-in)

### Workspace Dock (Top)
- **Tabs:** Terminal, Backtesting, Gold Backtest, BTC Algo, Gold Algo, Positions, Portfolio, History, Risk, Settings, Health
- **Asset Filters:** All / BTC / Gold

### Bottom Nav (Mobile)
- Home, Backtest, Trade, Portfolio, More (drawer)

### Command Palette (⌘K)
- Quick navigation, actions, theme switching

---

## ♿ Accessibility

### Color Contrast
- **Minimum:** 4.5:1 (WCAG AA)
- **Large Text:** 3:1
- **UI Components:** 3:1

### Keyboard Navigation
- **Tab Order:** Logical, visible focus rings
- **Shortcuts:** ⌘K (palette), ⌘⇧T (theme), ⌘⇧E (emergency stop)
- **Focus Trap:** Modals, drawers, dropdowns
- **Escape:** Closes modals, dropdowns, palettes

### Screen Readers
- **ARIA Labels:** All icon buttons, inputs, interactive elements
- **Live Regions:** KPI updates (`polite`), Alerts (`assertive`)
- **Tables:** `role="grid"`, sortable headers announced
- **Charts:** `role="img"`, keyboard navigation (arrows)

### Reduced Motion
- All non-essential animations disabled
- Instant value updates
- No auto-playing animations

### Color Blind Safe
- P&L uses sign (+/−) + icon + color
- Status uses icon + text + color
- Charts use patterns + shapes + color

---

## 📊 Data Visualization

### Charts (Recharts + Lightweight Charts)
- **Area Charts:** Equity curves, balance curves
- **Bar Charts:** Daily P&L, volume
- **Candlestick:** OHLC, Lightweight Charts
- **Sparkline:** Mini charts in cards
- **Donut:** Concentration, allocation

### Trade Markers
| Type | Shape | Color |
|------|-------|-------|
| Entry | ▲ (triangle up) | Blue |
| Take Profit | ▼ (triangle down) | Green |
| Stop Loss | ▼ (triangle down) | Red |
| Trailing SL | ◆ (diamond) | Amber |
| Scheduled | ● (circle) | Gray |

### Real-time Updates
- **60fps Canvas** for live charts
- **WebSocket** for live prices
- **WebSocket** for live positions
- **Polling** for order updates

---

## 📱 Responsive Behavior

| Component | Mobile (<640px) | Tablet (640-1024px) | Desktop (>1024px) |
|-----------|-----------------|---------------------|-------------------|
| NavRail | Drawer (slide-in) | Collapsed (64px) | Expanded (240px) |
| Topbar | Stacked, compact | Horizontal | Full |
| Tables | Card layout | Horizontal scroll | Full |
| Modals | Full-screen (bottom sheet) | Centered | Centered |
| Cards | Single column | 2-col grid | 3-4 col grid |
| Charts | Full width | Full width | Full width |
| Forms | Stacked | 2-col grid | 3-4 col grid |

---

## 🔧 Technical Stack

| Layer | Technology |
|-------|------------|
| Framework | React 18 + TypeScript + Vite |
| State | TanStack Query (React Query) |
| Routing | React Router v6 |
| Styling | CSS Custom Properties + CSS Modules |
| Animation | GSAP 3.12 + Motion (Framer Motion v12) |
| Charts | Recharts + Lightweight Charts |
| Tables | react-window + react-virtualized-auto-sizer |
| Icons | Lucide React |
| Testing | Vitest + Playwright |
| Storybook | 8.6 + React-Vite |

---

## 📁 File Structure

```
frontend/
├── src/
│   ├── components/
│   │   ├── ui/              # Primitive components
│   │   ├── forms/           # Form components
│   │   ├── modals/          # Modal components
│   │   ├── stories/         # Storybook stories
│   │   └── index.ts         # Barrel exports
│   ├── pages/               # Page components
│   ├── hooks/               # Custom hooks
│   ├── utils/               # Utilities (gsap, cn, format)
│   ├── context/             # React contexts
│   ├── api/                 # API clients
│   ├── styles/
│   │   ├── tokens.css       # Design tokens
│   │   ├── global.css       # Global styles
│   │   └── layout.css       # Layout system
│   ├── App.tsx
│   ├── main.tsx
│   └── style.css            # Main entry
├── .storybook/
│   ├── main.ts              # Storybook config
│   └── preview.tsx          # Global preview config
└── stories/                 # Component stories
```

---

## 🚀 Deployment

### Build Commands
```bash
# Development
npm run dev          # Vite dev server
npm run storybook    # Storybook dev server

# Production
npm run build        # Production build
npm run build-storybook  # Static Storybook site
```

### Docker
```bash
docker-compose build frontend
docker-compose up -d
```

### Environment Variables
```env
# Required
DATABASE_URL=postgresql://...
API_TOKEN=...
AUTH_SECRET=...

# Optional
DELTA_API_KEY=...
NVIDIA_NIM_API_KEY=...
SMTP_HOST=...
```

---

## 📚 Related Documents

- [PRD.md](../PRD.md) - Product Requirements
- [CHANGELOG.md](../CHANGELOG.md) - Version History
- [REDESIGN_IMPLEMENTATION_PLAN.md](../REDESIGN_IMPLEMENTATION_PLAN.md) - Implementation Plan
- [API Documentation](../backend/README.md)

---

## 📝 Changelog

| Version | Date | Changes |
|---------|------|---------|
| 1.0.0 | Dec 2025 | Initial design system release |
| 1.1.0 | Dec 2025 | Storybook integration, component stories |

---

*Last Updated: December 2025*  
*Maintained by: Delta Research Terminal Team*