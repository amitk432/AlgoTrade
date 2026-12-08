# Shared Components Design System

> **Global component specifications** — Used across all pages. Page-specific overrides in `pages/*.md` take precedence.

---

## Design Tokens (Extended)

### Semantic Colors (Trading-Specific)

```css
:root {
  /* P&L Colors */
  --color-pnl-positive: #22C55E;
  --color-pnl-negative: #EF4444;
  --color-pnl-neutral: #94A3B8;
  
  /* Position Colors */
  --color-long: #3B82F6;
  --color-short: #F59E0B;
  --color-flat: #94A3B8;
  
  /* Greeks */
  --color-delta: #3B82F6;
  --color-gamma: #A855F7;
  --color-theta: #22C55E;
  --color-vega: #A855F7;
  
  /* Risk */
  --color-var: #EF4444;
  --color-max-dd-ok: #22C55E;
  --color-max-dd-warn: #F59E0B;
  --color-max-dd-danger: #EF4444;
  
  /* Status */
  --color-armed: #22C55E;
  --color-triggered: #EF4444;
  --color-monitoring: #3B82F6;
  --color-waiting: #94A3B8;
  --color-error: #EF4444;
  
  /* Data Sources */
  --color-source-ticks: #3B82F6;
  --color-source-hybrid: #A855F7;
  --color-source-candles: #F59E0B;
  --color-source-deribit: #64748B;
  
  /* Exit Reasons */
  --color-exit-tp: #22C55E;
  --color-exit-sl: #EF4444;
  --color-exit-trail: #F59E0B;
  --color-exit-sched: #94A3B8;
  --color-exit-be: #A855F7;
  
  /* Gold */
  --color-gold: #F59E0B;
  --color-gold-light: #FCD34D;
  --color-gold-dark: #B45309;
}
```

### Motion Tokens

```css
:root {
  --motion-instant: 0ms;
  --motion-fast: 150ms;
  --motion-normal: 250ms;
  --motion-slow: 350ms;
  --motion-slower: 500ms;
  --motion-page: 400ms;
  
  --ease-in: cubic-bezier(0.4, 0, 1, 1);
  --ease-out: cubic-bezier(0, 0, 0.2, 1);
  --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
  --ease-back: cubic-bezier(0.34, 1.56, 0.64, 1);
  --ease-spring: cubic-bezier(0.175, 0.885, 0.32, 1.275);
  
  /* Chart-specific */
  --motion-equity-draw: 2000ms;
  --motion-marker-pulse: 600ms;
  --motion-counter: 800ms;
  --motion-skeleton: 1500ms;
}
```

### Z-Index Scale

```css
:root {
  --z-dropdown: 100;
  --z-sticky: 200;
  --z-modal-backdrop: 1000;
  --z-modal: 1010;
  --z-toast: 2000;
  --z-tooltip: 3000;
  --z-command-palette: 4000;
}
```

---

## Component Library

### 1. Button

#### Variants
| Variant | Background | Text | Border | Hover | Focus Ring |
|---------|------------|------|--------|-------|------------|
| Primary | `--color-accent` | `--color-on-accent` | None | Opacity 0.9, translateY(-1px) | `--color-ring` |
| Secondary | Transparent | `--color-foreground` | 2px `--color-border` | BG `--color-muted` | `--color-ring` |
| Ghost | Transparent | `--color-muted-foreground` | None | BG `--color-muted` | `--color-ring` |
| Danger | `--color-destructive` | `--color-on-destructive` | None | Opacity 0.9, translateY(-1px) | `--color-ring` |
| Success | `--color-pnl-positive` | `#0F172A` | None | Opacity 0.9 | `--color-ring` |

#### States
```css
.btn {
  padding: 10px 20px;
  border-radius: 8px;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  transition: all var(--motion-normal) var(--ease-out);
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none !important;
}

.btn:active:not(:disabled) {
  transform: scale(0.98);
}

/* Loading state */
.btn.loading .btn-text { opacity: 0; }
.btn.loading .spinner { 
  width: 16px; height: 16px; 
  border: 2px solid currentColor; 
  border-right-color: transparent; 
  border-radius: 50%; 
  animation: spin 0.8s linear infinite; 
}

@keyframes spin { to { transform: rotate(360deg); } }
```

#### Sizes
| Size | Padding | Font | Icon |
|------|---------|------|------|
| Sm | 6px 12px | 12px | 14px |
| Md | 10px 20px | 13px | 16px |
| Lg | 14px 28px | 14px | 18px |

---

### 2. Input / Select / Textarea

```css
.input, .select, .textarea {
  width: 100%;
  padding: 10px 14px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-card);
  color: var(--color-foreground);
  font-size: 13px;
  font-family: var(--font-body);
  transition: all var(--motion-fast) var(--ease-out);
}

.input:focus, .select:focus, .textarea:focus {
  outline: none;
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-accent) 15%, transparent);
}

.input::placeholder { color: var(--color-muted-foreground); }

/* Error state */
.input.error { border-color: var(--color-destructive); }
.input.error:focus { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-destructive) 15%, transparent); }

/* Label */
.field-label {
  display: block;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-muted-foreground);
  margin-bottom: 6px;
}

/* Helper text */
.field-hint {
  font-size: 11px;
  color: var(--color-muted-foreground);
  margin-top: 4px;
}

.field-error {
  font-size: 11px;
  color: var(--color-destructive);
  margin-top: 4px;
  animation: slideDown var(--motion-fast) var(--ease-out);
}

@keyframes slideDown {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}
```

#### Custom Select (Dropdown)
```css
.select-wrapper { position: relative; }

.select-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 40px; /* chevron space */
}

.select-options {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 8px;
  box-shadow: var(--shadow-lg);
  overflow: hidden;
  z-index: var(--z-dropdown);
  animation: fadeIn var(--motion-fast) var(--ease-out);
}

.select-option {
  padding: 10px 14px;
  cursor: pointer;
  transition: background var(--motion-fast);
}

.select-option:hover,
.select-option.highlighted {
  background: var(--color-muted);
}

.select-option.selected {
  background: color-mix(in srgb, var(--color-accent) 15%, transparent);
  color: var(--color-accent);
}
```

---

### 3. Card

```css
.card {
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  padding: 20px;
  transition: all var(--motion-normal) var(--ease-out);
}

.card:hover {
  border-color: color-mix(in srgb, var(--color-accent) 30%, var(--color-border));
  box-shadow: var(--shadow-md);
}

.card.interactive {
  cursor: pointer;
}

.card.interactive:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-lg);
}

.card.interactive:active {
  transform: translateY(0);
}

/* Card variants */
.card.kpi {
  padding: 16px;
}

.card.chart {
  padding: 0;
  overflow: hidden;
}

.card.compact {
  padding: 12px;
}
```

---

### 4. Table (Data Grid)

```css
.table-container {
  overflow-x: auto;
  border-radius: 8px;
  border: 1px solid var(--color-border);
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.table th {
  padding: 10px 12px;
  text-align: left;
  font-weight: 600;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-muted-foreground);
  background: var(--color-muted);
  border-bottom: 1px solid var(--color-border);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background var(--motion-fast);
}

.table th:hover { background: var(--color-border); }

.table th.sorted::after {
  content: '▲';
  margin-left: 4px;
  font-size: 8px;
  color: var(--color-accent);
}

.table th.sorted.desc::after { content: '▼'; }

.table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-border);
  vertical-align: middle;
}

.table tbody tr {
  transition: background var(--motion-fast);
}

.table tbody tr:hover {
  background: var(--color-muted);
}

.table tbody tr.selected {
  background: color-mix(in srgb, var(--color-accent) 10%, transparent);
}

.table tbody tr:last-child td { border-bottom: none; }

/* Numeric column */
.table td.num { text-align: right; font-variant-numeric: tabular-nums; font-family: var(--font-heading); }

/* Mobile cards */
@media (max-width: 640px) {
  .table thead { display: none; }
  .table, .table tbody, .table tr, .table td { display: block; width: 100%; }
  .table tr { padding: 12px; border-bottom: 1px solid var(--color-border); }
  .table td { 
    display: flex; justify-content: space-between; padding: 4px 0; border: none; 
  }
  .table td::before { 
    content: attr(data-label); 
    font-weight: 600; 
    font-size: 10px; 
    color: var(--color-muted-foreground); 
  }
  .table td.num { text-align: right; }
}
```

#### Virtualized Table Props
- `rowHeight: 36` (compact) / `44` (standard)
- `overscan: 5`
- `onRowClick`, `onRowDoubleClick`

---

### 5. Modal / Dialog

```css
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: var(--z-modal-backdrop);
  animation: fadeIn var(--motion-normal) var(--ease-out);
}

.modal {
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  max-width: 560px;
  width: 100%;
  max-height: 90vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  animation: modalEnter var(--motion-page) var(--ease-back);
}

@keyframes modalEnter {
  from { opacity: 0; transform: scale(0.96) translateY(8px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

.modal-header {
  padding: 20px 24px;
  border-bottom: 1px solid var(--color-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--color-foreground);
}

.modal-close {
  width: 32px; height: 32px;
  border-radius: 8px;
  background: transparent;
  border: none;
  color: var(--color-muted-foreground);
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all var(--motion-fast);
}

.modal-close:hover { background: var(--color-muted); color: var(--color-foreground); }

.modal-body {
  padding: 24px;
  overflow-y: auto;
  flex: 1;
}

.modal-footer {
  padding: 16px 24px;
  border-top: 1px solid var(--color-border);
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}

/* Large modal */
.modal.lg { max-width: 800px; }
.modal.xl { max-width: 1000px; }
.modal.full { max-width: 95vw; max-height: 95vh; }

/* Slide-over panel (right) */
.slideover {
  position: fixed;
  top: 0; right: 0; bottom: 0;
  width: 400px;
  max-width: 100vw;
  background: var(--color-card);
  border-left: 1px solid var(--color-border);
  box-shadow: var(--shadow-xl);
  z-index: var(--z-modal);
  display: flex;
  flex-direction: column;
  animation: slideInRight var(--motion-page) var(--ease-out);
}

@keyframes slideInRight {
  from { transform: translateX(100%); }
  to { transform: translateX(0); }
}

.slideover.closing { animation: slideOutRight var(--motion-normal) var(--ease-in) forwards; }
@keyframes slideOutRight { to { transform: translateX(100%); } }
```

---

### 5. Tooltip

```css
.tooltip {
  position: absolute;
  padding: 8px 12px;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: 11px;
  border-radius: 6px;
  white-space: nowrap;
  z-index: var(--z-tooltip);
  pointer-events: none;
  animation: tooltipEnter var(--motion-fast) var(--ease-out);
}

@keyframes tooltipEnter {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

.tooltip::after {
  content: '';
  position: absolute;
  width: 8px; height: 8px;
  background: inherit;
  transform: rotate(45deg);
}

/* Positions */
.tooltip.top { bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%); }
.tooltip.top::after { top: 100%; left: 50%; transform: translateX(-50%) rotate(45deg); }
.tooltip.bottom { top: calc(100% + 8px); left: 50%; transform: translateX(-50%); }
.tooltip.bottom::after { bottom: 100%; left: 50%; transform: translateX(-50%) rotate(45deg); }
```

---

### 6. Toast / Notification

```css
.toast-container {
  position: fixed;
  bottom: 24px; right: 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  z-index: var(--z-toast);
  pointer-events: none;
}

.toast {
  pointer-events: auto;
  padding: 14px 18px;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 10px;
  box-shadow: var(--shadow-xl);
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 280px;
  max-width: 420px;
  animation: toastEnter var(--motion-normal) var(--ease-back);
}

@keyframes toastEnter {
  from { opacity: 0; transform: translateX(100%) translateY(20px); }
  to { opacity: 1; transform: translateX(0) translateY(0); }
}

.toast.closing { animation: toastExit var(--motion-normal) var(--ease-in) forwards; }
@keyframes toastExit { to { opacity: 0; transform: translateX(100%) translateY(20px); } }

.toast.success { border-left: 4px solid var(--color-pnl-positive); }
.toast.error { border-left: 4px solid var(--color-destructive); }
.toast.warning { border-left: 4px solid var(--color-warning); }
.toast.info { border-left: 4px solid var(--color-delta); }

.toast-icon { flex-shrink: 0; width: 20px; height: 20px; }
.toast-content { flex: 1; }
.toast-title { font-weight: 600; font-size: 13px; margin-bottom: 2px; }
.toast-message { font-size: 12px; color: var(--color-muted-foreground); line-height: 1.4; }
.toast-close { color: var(--color-muted-foreground); cursor: pointer; padding: 2px; }
```

---

### 7. Badge / Pill

```css
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.badge.success { background: color-mix(in srgb, var(--color-pnl-positive) 15%, transparent); color: var(--color-pnl-positive); }
.badge.warning { background: color-mix(in srgb, var(--color-warning) 15%, transparent); color: var(--color-warning); }
.badge.error { background: color-mix(in srgb, var(--color-destructive) 15%, transparent); color: var(--color-destructive); }
.badge.info { background: color-mix(in srgb, var(--color-delta) 15%, transparent); color: var(--color-delta); }
.badge.neutral { background: var(--color-muted); color: var(--color-muted-foreground); }

/* With pulse animation */
.badge.pulse::before {
  content: '';
  width: 6px; height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: pulse 2s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.5; transform: scale(0.8); }
}
```

---

### 8. KPI Card / Metric Display

```css
.kpi-card {
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  padding: 16px;
  transition: all var(--motion-normal) var(--ease-out);
}

.kpi-label {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-muted-foreground);
  margin-bottom: 6px;
}

.kpi-value {
  font-family: var(--font-heading);
  font-size: 24px;
  font-weight: 700;
  color: var(--color-foreground);
  line-height: 1.2;
}

.kpi-value.positive { color: var(--color-pnl-positive); }
.kpi-value.negative { color: var(--color-pnl-negative); }

.kpi-sub {
  font-size: 11px;
  color: var(--color-muted-foreground);
  margin-top: 4px;
}

.kpi-trend {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  margin-top: 8px;
}

.kpi-trend.up { color: var(--color-pnl-positive); }
.kpi-trend.down { color: var(--color-pnl-negative); }
```

#### Animated Counter (for KPI values)
```jsx
// React component using GSAP
function AnimatedCounter({ value, duration = 800, decimals = 2, prefix = '', suffix = '' }) {
  const ref = useRef(null);
  const prevValue = useRef(value);
  
  useEffect(() => {
    if (prevValue.current === value) return;
    gsap.to({ val: prevValue.current }, {
      val: value,
      duration: duration / 1000,
      ease: 'power2.out',
      onUpdate: function() {
        if (ref.current) {
          ref.current.textContent = prefix + this.targets()[0].val.toFixed(decimals) + suffix;
        }
      },
      onComplete: () => { prevValue.current = value; }
    });
  }, [value]);
  
  return <span ref={ref} className="kpi-value">{prefix}{value.toFixed(decimals)}{suffix}</span>;
}
```

---

### 9. Chart Containers

```css
.chart-container {
  position: relative;
  width: 100%;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  overflow: hidden;
}

.chart-container canvas {
  display: block;
}

.chart-tooltip {
  position: absolute;
  pointer-events: none;
  z-index: 10;
  padding: 10px 12px;
  background: var(--color-primary);
  color: var(--color-on-primary);
  border-radius: 8px;
  font-size: 11px;
  font-family: var(--font-body);
  box-shadow: var(--shadow-lg);
  white-space: nowrap;
  animation: fadeIn var(--motion-fast) var(--ease-out);
}

.chart-tooltip .label { font-weight: 600; margin-bottom: 4px; }
.chart-tooltip .row { display: flex; gap: 12px; margin: 2px 0; }
.chart-tooltip .row .key { color: var(--color-muted-foreground); }
.chart-tooltip .row .val { font-family: var(--font-heading); }

/* Crosshair */
.chart-crosshair {
  position: absolute;
  pointer-events: none;
  z-index: 5;
}

.chart-crosshair.v { width: 1px; height: 100%; background: var(--color-border); }
.chart-crosshair.h { height: 1px; width: 100%; background: var(--color-border); }
```

---

### 10. Command Palette (⌘K)

```css
.command-palette-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
  z-index: var(--z-command-palette);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 10vh;
  animation: fadeIn var(--motion-fast) var(--ease-out);
}

.command-palette {
  width: 640px;
  max-width: 90vw;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  box-shadow: var(--shadow-xl);
  overflow: hidden;
  animation: paletteEnter var(--motion-page) var(--ease-back);
}

@keyframes paletteEnter {
  from { opacity: 0; transform: scale(0.96) translateY(-20px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

.palette-input {
  width: 100%;
  padding: 16px 20px;
  border: none;
  background: var(--color-muted);
  color: var(--color-foreground);
  font-size: 16px;
  font-family: var(--font-body);
  outline: none;
}

.palette-input::placeholder { color: var(--color-muted-foreground); }

.palette-sections { max-height: 50vh; overflow-y: auto; }

.palette-section {
  border-top: 1px solid var(--color-border);
}

.palette-section:first-child { border-top: none; }

.palette-section-title {
  padding: 8px 16px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-muted-foreground);
}

.palette-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  cursor: pointer;
  transition: background var(--motion-fast);
}

.palette-item:hover,
.palette-item.selected {
  background: var(--color-muted);
}

.palette-item-icon { width: 18px; height: 18px; color: var(--color-muted-foreground); flex-shrink: 0; }
.palette-item-label { font-size: 13px; color: var(--color-foreground); flex: 1; }
.palette-item-shortcut { font-size: 11px; color: var(--color-muted-foreground); font-family: var(--font-heading); }
.palette-item-group { font-size: 10px; color: var(--color-muted-foreground); text-transform: uppercase; }
```

---

### 11. Navigation Rail / Sidebar

```css
.nav-rail {
  position: fixed;
  left: 0; top: 0; bottom: 0;
  width: 64px;
  background: var(--color-card);
  border-right: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  z-index: var(--z-sticky);
  transition: width var(--motion-page) var(--ease-in-out);
}

.nav-rail.expanded { width: 240px; }

.nav-brand {
  height: 56px;
  display: flex;
  align-items: center;
  padding: 0 16px;
  border-bottom: 1px solid var(--color-border);
}

.nav-brand-icon { width: 28px; height: 28px; color: var(--color-accent); flex-shrink: 0; }
.nav-brand-text { 
  margin-left: 12px; 
  font-weight: 700; 
  font-size: 14px; 
  white-space: nowrap; 
  opacity: 0; 
  transition: opacity var(--motion-fast);
}
.nav-rail.expanded .nav-brand-text { opacity: 1; }

.nav-groups { flex: 1; overflow-y: auto; padding: 12px 8px; }

.nav-group-title {
  padding: 8px 12px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-muted-foreground);
  white-space: nowrap;
  opacity: 0;
  transition: opacity var(--motion-fast);
}
.nav-rail.expanded .nav-group-title { opacity: 1; }

.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  color: var(--color-muted-foreground);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
  transition: all var(--motion-fast);
  white-space: nowrap;
}

.nav-item:hover {
  background: var(--color-muted);
  color: var(--color-foreground);
}

.nav-item.active {
  background: color-mix(in srgb, var(--color-accent) 15%, transparent);
  color: var(--color-accent);
}

.nav-item-icon { width: 20px; height: 20px; flex-shrink: 0; }

.nav-item-text { opacity: 0; transition: opacity var(--motion-fast); }
.nav-rail.expanded .nav-item-text { opacity: 1; }

/* Mobile drawer */
@media (max-width: 640px) {
  .nav-rail {
    transform: translateX(-100%);
    width: 280px;
    box-shadow: var(--shadow-xl);
  }
  .nav-rail.mobile-open { transform: translateX(0); }
  .nav-rail.mobile-open .nav-item-text { opacity: 1; }
  .nav-rail.mobile-open .nav-group-title { opacity: 1; }
  .nav-rail.mobile-open .nav-brand-text { opacity: 1; }
}
```

---

### 12. Tabs / Segmented Control

```css
.tabs {
  display: flex;
  gap: 4px;
  background: var(--color-muted);
  border-radius: 8px;
  padding: 4px;
}

.tab {
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-muted-foreground);
  background: transparent;
  border: none;
  cursor: pointer;
  transition: all var(--motion-fast);
}

.tab:hover { color: var(--color-foreground); }

.tab.active {
  background: var(--color-card);
  color: var(--color-accent);
  box-shadow: var(--shadow-sm);
}

/* Segmented control (pill style) */
.segmented {
  display: flex;
  gap: 2px;
}

.segmented .tab { border-radius: 6px; }
```

---

### 13. Skeleton Loader

```css
.skeleton {
  background: linear-gradient(
    90deg,
    var(--color-muted) 25%,
    var(--color-border) 50%,
    var(--color-muted) 75%
  );
  background-size: 200% 100%;
  animation: shimmer var(--motion-skeleton) ease-in-out infinite;
  border-radius: 8px;
}

@keyframes shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.skeleton.text { height: 16px; width: 100%; }
.skeleton.text.lg { height: 24px; }
.skeleton.card { height: 200px; border-radius: 12px; }
.skeleton.table-row { height: 36px; }
.skeleton.kpi { height: 100px; border-radius: 12px; }
.skeleton.chart { height: 300px; border-radius: 12px; }
```

---

### 14. Progress / Loading States

```css
/* Circular progress */
.progress-ring {
  transform: rotate(-90deg);
}

.progress-ring-bg {
  fill: none;
  stroke: var(--color-border);
  stroke-width: 4;
}

.progress-ring-fill {
  fill: none;
  stroke: var(--color-accent);
  stroke-width: 4;
  stroke-linecap: round;
  transition: stroke-dashoffset var(--motion-normal) var(--ease-out);
}

/* Linear progress */
.progress-bar {
  height: 4px;
  background: var(--color-muted);
  border-radius: 999px;
  overflow: hidden;
}

.progress-bar-fill {
  height: 100%;
  background: var(--color-accent);
  border-radius: 999px;
  transform-origin: left center;
  transition: transform var(--motion-normal) var(--ease-out);
}

/* Spinner */
.spinner {
  width: 20px; height: 20px;
  border: 2px solid var(--color-border);
  border-top-color: var(--color-accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.spinner.sm { width: 16px; height: 16px; border-width: 1.5px; }
.spinner.lg { width: 32px; height: 32px; border-width: 3px; }
```

---

### 15. Toggle Switch

```css
.toggle {
  position: relative;
  width: 44px; height: 24px;
  border-radius: 999px;
  background: var(--color-toggle-off);
  border: none;
  cursor: pointer;
  transition: background var(--motion-fast);
}

.toggle:focus-visible { outline: 2px solid var(--color-ring); outline-offset: 2px; }

.toggle.on { background: var(--color-toggle-on); }

.toggle-thumb {
  position: absolute;
  top: 2px; left: 2px;
  width: 20px; height: 20px;
  border-radius: 50%;
  background: white;
  box-shadow: var(--shadow-sm);
  transition: transform var(--motion-normal) var(--ease-back);
}

.toggle.on .toggle-thumb { transform: translateX(20px); }
```

---

### 16. Avatar

```css
.avatar {
  width: 40px; height: 40px;
  border-radius: 50%;
  object-fit: cover;
  border: 2px solid var(--color-border);
}

.avatar.sm { width: 32px; height: 32px; }
.avatar.lg { width: 56px; height: 56px; }
.avatar.xl { width: 80px; height: 80px; }

.avatar-fallback {
  width: 100%; height: 100%;
  border-radius: 50%;
  background: var(--color-muted);
  color: var(--color-muted-foreground);
  font-weight: 600;
  font-size: 14px;
  display: flex; align-items: center; justify-content: center;
}
```

---

### 17. Dropdown Menu

```css
.dropdown {
  position: relative;
}

.dropdown-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  min-width: 200px;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
  padding: 8px 0;
  z-index: var(--z-dropdown);
  animation: fadeIn var(--motion-fast) var(--ease-out);
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  color: var(--color-foreground);
  font-size: 13px;
  text-decoration: none;
  transition: background var(--motion-fast);
  border: none;
  background: none;
  width: 100%;
  text-align: left;
  cursor: pointer;
}

.dropdown-item:hover { background: var(--color-muted); }

.dropdown-item.danger { color: var(--color-destructive); }
.dropdown-item.danger:hover { background: color-mix(in srgb, var(--color-destructive) 10%, transparent); }

.dropdown-divider { height: 1px; background: var(--color-border); margin: 8px 0; }

.dropdown-item-icon { width: 16px; height: 16px; flex-shrink: 0; }
```

---

## Animation Utilities (GSAP)

### Common Patterns

```js
// Fade in up (staggered)
function fadeInUp(elements, { stagger = 0.06, delay = 0, duration = 0.4 } = {}) {
  return gsap.from(elements, { 
    opacity: 0, y: 16, duration, stagger, delay, ease: 'power2.out' 
  });
}

// Fade in scale (modals, cards)
function fadeInScale(element, { duration = 0.3, delay = 0 } = {}) {
  return gsap.from(element, { 
    opacity: 0, scale: 0.96, duration, delay, ease: 'power2.out' 
  });
}

// Slide in from right (panels)
function slideInRight(element, { duration = 0.35, delay = 0 } = {}) {
  return gsap.from(element, { 
    x: '100%', opacity: 0, duration, delay, ease: 'power2.out' 
  });
}

// Counter animation
function animateCounter(element, target, { duration = 0.8, decimals = 2, prefix = '', suffix = '' } = {}) {
  const obj = { val: parseFloat(element.textContent) || 0 };
  return gsap.to(obj, {
    val: target,
    duration,
    ease: 'power2.out',
    onUpdate: () => {
      element.textContent = prefix + obj.val.toFixed(decimals) + suffix;
    }
  });
}

// Flash highlight (for updates)
function flashHighlight(element, { color = 'var(--color-pnl-positive)', duration = 0.5 } = {}) {
  return gsap.fromTo(element, 
    { backgroundColor: color + '33' }, 
    { backgroundColor: 'transparent', duration, ease: 'power1.out' }
  );
}

// Pulse (for live indicators)
function pulse(element, { scale = 1.3, duration = 1 } = {}) {
  return gsap.to(element, { 
    scale, opacity: 0.7, duration, repeat: -1, yoyo: true, ease: 'power1.inOut' 
  });
}

// Reduced motion guard
function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animateIfAllowed(animationFn, fallbackFn) {
  if (prefersReducedMotion()) {
    return fallbackFn ? fallbackFn() : Promise.resolve();
  }
  return animationFn();
}
```

---

## Responsive Breakpoints

```css
:root {
  --bp-sm: 640px;   /* Mobile landscape / small tablet */
  --bp-md: 768px;   /* Tablet */
  --bp-lg: 1024px;  /* Small desktop */
  --bp-xl: 1280px;  /* Desktop */
  --bp-2xl: 1536px; /* Large desktop */
}

/* Container widths */
.container { width: 100%; max-width: 1400px; margin: 0 auto; padding: 0 var(--space-lg); }
.container-fluid { width: 100%; padding: 0 var(--space-lg); }

/* Grid */
.grid { display: grid; gap: var(--space-lg); }
.grid-cols-1 { grid-template-columns: 1fr; }
.grid-cols-2 { grid-template-columns: repeat(2, 1fr); }
.grid-cols-3 { grid-template-columns: repeat(3, 1fr); }
.grid-cols-4 { grid-template-columns: repeat(4, 1fr); }

@media (max-width: 1024px) {
  .grid-cols-4 { grid-template-columns: repeat(2, 1fr); }
  .grid-cols-3 { grid-template-columns: repeat(2, 1fr); }
}

@media (max-width: 640px) {
  .grid-cols-2, .grid-cols-3, .grid-cols-4 { grid-template-columns: 1fr; }
}
```

---

## Accessibility Checklist (Per Component)

| Component | Focus | ARIA | Keyboard | Color | Motion |
|-----------|-------|------|----------|-------|--------|
| Button | Visible ring | `aria-pressed` for toggle | Enter/Space | 4.5:1 | Respect reduced |
| Input | Ring + label | `aria-describedby` error/hint | Tab | 4.5:1 | - |
| Select | Ring | `aria-expanded`, `aria-activedescendant` | Arrows, Enter, Esc | 4.5:1 | - |
| Table | Row focus | `role="grid"` | Arrows, Home/End | 4.5:1 | - |
| Modal | Trap focus | `role="dialog"`, `aria-modal`, `aria-labelledby` | Esc close, Tab trap | 4.5:1 | Instant close |
| Toast | - | `aria-live="polite"` | - | 4.5:1 | Instant |
| Chart | Crosshair focus | `role="img"`, `aria-label` | Arrows navigate | Patterns + color | Pause animation |
| Tabs | Tab focus | `role="tablist"`, `aria-selected` | Arrows, Home/End | 4.5:1 | - |
| Tooltip | - | `role="tooltip"` | - | 4.5:1 | - |
| Badge | - | - | - | 4.5:1 | Pulse respects reduced |
| KPI | - | `aria-live="polite"` | - | 4.5:1 | Counter respects reduced |
| Nav | Visible | `role="navigation"` | Arrows | 4.5:1 | - |