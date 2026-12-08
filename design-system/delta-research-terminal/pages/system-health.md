# System Health Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Monitoring Dashboard

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  HEADER: "System Health"  |  Execution Mode Badge  |  Last Refresh          │
├─────────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────┐             │
│  │  EXECUTION  │ │   DELTA     │ │   ARCHIVE   │ │  WORKERS    │             │
│  │   MODE      │ │  CONNECTION │ │   STATUS    │ │  STATUS     │             │
│  │             │ │             │ │             │ │             │             │
│  │  [LIVE]     │ │  ● Connected│ │  ✓ Complete │ │  ● Healthy  │             │
│  │  Paper/Close│ │  Latency:45ms│ │  89.99M     │ │  3/3 Running│             │
│  └─────────────┘ └─────────────┘ └─────────────┘ └─────────────┘             │
├─────────────────────────────────────────────────────────────────────────────┤
│  PROTECTION STATUS                                                          │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │  Balance Protection: [ARMED ●]  |  Last Check: 120ms ago           │    │
│  │  Accounts Protected: 3  |  Peak P&L: +$1,234  |  Floor: +$50       │    │
│  │  Quota Usage: 12%  |  429 Backoffs: 0  |  Errors (24h): 0         │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
├──────────────────┬──────────────────────────────────────────────────────────┤
│  WORKER DETAILS  │  RECENT EVENTS / LOGS                                    │
│  (400px)         │  (flex)                                                  │
│                  │  • Real-time log stream                                  │
│  • Backtest      │  • Filter: Level / Source / Time                         │
│    Worker: ●     │  • Pause/Resume (⌘+P)                                    │
│  • Realtime      │  • Export                                                │
│    Worker: ●     │                                                          │
│  • Protection: ● │                                                          │
│  • Gold Rec: ○   │                                                          │
│                  │                                                          │
│  Queue Depth: 12 │                                                          │
│  Avg Latency: 45ms                                                         │
└──────────────────┴──────────────────────────────────────────────────────────┘
```

---

## Component Specs

### Status Cards (Top Row)
- **Layout:** 4-column grid, responsive (2-col < 1024px, 1-col < 640px)
- **States:** 
  - **Healthy:** Green dot pulse (2s infinite), `--color-accent`
  - **Warning:** Amber dot pulse, `--color-warning` (`#F59E0B`)
  - **Error:** Red dot pulse, `--color-destructive`
  - **Inactive:** Gray dot, `--color-muted-foreground`
- **Animation:** 
  - Mount: Staggered scale 0→1 (200ms, back.out(1.4), stagger 0.08s)
  - State change: Dot scale pulse (1→1.3→1, 300ms)
  - Latency value: Counter animate (300ms)

### Protection Status Card
- **Visual:** Large status badge (ARMED/DISARMED/TRIGGERED)
- **Metrics Grid:** 2×3 layout with live values
- **Animation:** 
  - Armed: Green pulse ring around badge (2s infinite)
  - Triggered: Red flash (background, 500ms) + shake
  - Metric updates: Counter animate

### Worker Details (Left Panel)
- **List Items:** Worker name | Status badge | Queue depth | Avg latency | Last heartbeat
- **Progress Bars:** Queue depth (visual bar, 0-100%)
- **Animation:** 
  - Heartbeat: Green flash on update (200ms)
  - Queue bar: Width animate (400ms, power1.out)
  - Status change: Badge transition (scale + color cross-fade)

### Log Stream (Right Panel)
- **Virtualized List:** 100 visible rows, infinite scroll up
- **Row Format:** `[TIME] [LEVEL] [SOURCE] MESSAGE`
- **Level Colors:** 
  - ERROR: Red text + left border
  - WARN: Amber
  - INFO: Muted foreground
  - DEBUG: Dim
- **Animation:** 
  - New log: Slides down from top (200ms), highlight flash (1s)
  - Pause: "⏸ Paused" banner slides down (300ms)
  - Filter: Rows cross-fade (150ms)

---

## Motion Specifications

### Live Metrics Updates
```js
// Status card dot pulse (when healthy)
gsap.to('.status-dot.healthy', { 
  scale: 1.3, opacity: 0.5, duration: 1, repeat: -1, yoyo: true, ease: 'power1.inOut' 
});

// Latency counter
gsap.to('.latency-value', { 
  innerText: newVal, duration: 0.4, ease: 'power1.out', snap: { innerText: 1 } 
});

// Queue depth bar
gsap.to('.queue-bar-fill', { 
  scaleX: percent/100, duration: 0.5, ease: 'power2.out', transformOrigin: 'left center' 
});

// Protection status badge
gsap.to('.protection-badge.armed', { 
  boxShadow: '0 0 0 4px rgba(34,197,94,0.3)', duration: 1, repeat: -1, yoyo: true 
});

// Log row enter
gsap.fromTo('.log-row.new', 
  { opacity: 0, y: -20, backgroundColor: 'rgba(34,197,94,0.2)' }, 
  { opacity: 1, y: 0, backgroundColor: 'transparent', duration: 0.3, ease: 'power2.out' }
);
```

### Page Load
```js
gsap.from('.status-card', { 
  scale: 0.9, opacity: 0, duration: 0.4, stagger: 0.06, ease: 'back.out(1.4)' 
});
gsap.from('.protection-card', { 
  y: 20, opacity: 0, duration: 0.4, delay: 0.2, ease: 'power2.out' 
});
gsap.from('.worker-list .worker-row', { 
  x: -20, opacity: 0, duration: 0.3, stagger: 0.04, delay: 0.3, ease: 'power2.out' 
});
gsap.from('.log-row', { 
  opacity: 0, duration: 0.2, stagger: 0.01, delay: 0.4, ease: 'power1.out' 
});
```

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-healthy` | `#22C55E` | Healthy status |
| `--color-warning` | `#F59E0B` | Warning status |
| `--color-error` | `#EF4444` | Error status |
| `--color-inactive` | `#94A3B8` | Inactive/disabled |
| `--color-log-error` | `#EF4444` | Error log text |
| `--color-log-warn` | `#F59E0B` | Warn log text |
| `--color-log-info` | `#94A3B8` | Info log text |
| `--color-log-debug` | `#64748B` | Debug log text |

---

## Accessibility
- **Live Regions:** All metric values `aria-live="polite"`; protection status `aria-live="assertive"`
- **Keyboard:** 
  - `Tab` through cards, workers, logs
  - `⌘+P` Pause/resume log stream
  - `F` Focus filter input
  - `E` Export logs
- **Color Blind:** Status uses dot + text + icon, not color alone
- **Reduced Motion:** Disables pulses, animates values instantly
- **Screen Reader:** 
  - "Execution mode: Live trading. Delta Exchange: Connected, 45ms latency. Archive: 89.99 million records. Workers: 3 of 3 healthy. Balance protection: Armed, 3 accounts protected."