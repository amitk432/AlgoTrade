# Profile / Settings Page Design Override

> **Extends:** MASTER.md — Only differences are listed below.

---

## Page Layout: Two-Column Settings

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  PAGE HEADER: "Settings & Protection"                                       │
├──────────────────┬──────────────────────────────────────────────────────────┤
│  NAVIGATION      │  CONTENT PANEL                                           │
│  (280px)         │  (flex, min 600px)                                       │
│                  │                                                          │
│  • Profile       │  Section-based forms with                                │
│  • API Keys      │  animated transitions                                    │
│  • Trading       │                                                          │
│    Defaults      │                                                          │
│  • Balance       │                                                          │
│    Protection    │                                                          │
│  • SMTP /        │                                                          │
│    Digests       │                                                          │
│  • NVIDIA NIM    │                                                          │
│  • Security      │                                                          │
│  • Appearance    │                                                          │
└──────────────────┴──────────────────────────────────────────────────────────┘
```

### Navigation Rail
- **Active Item:** Background `rgba(34,197,94,0.15)`, left border 3px `--color-accent`
- **Animation:** Hover `x: 4px` (150ms); Active indicator slides (200ms, power2.out)
- **Icons:** Lucide icons, 20px, color `--color-muted-foreground` (active: `--color-accent`)

---

## Section Specs

### Profile Section
- **Fields:** Name, Email, Timezone, Preferred Currency (USD/INR), Language
- **Avatar:** Upload zone (drag-drop + click), preview circle 80px
- **Animation:** Avatar upload → processing spinner → preview fade-in (300ms)

### API Keys Section (Delta Exchange + Operator Token)
```
┌─────────────────────────────────────────────────────────────────┐
│  DELTA EXCHANGE INDIA                                           │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  API Key        [********************]  [Show] [Test]     │  │
│  │  API Secret     [********************]  [Show] [Test]     │  │
│  └───────────────────────────────────────────────────────────┘  │
│  Status: ● Connected (last sync: 2 min ago)                     │
│  [Save] [Remove]                                                │
├─────────────────────────────────────────────────────────────────┤
│  OPERATOR TOKEN (Workspace)                                     │
│  [Token input] [Save] [Remove]                                  │
└─────────────────────────────────────────────────────────────────┘
```
- **Show/Hide:** Eye icon toggles `type="password" ↔ "text"` (150ms cross-fade)
- **Test Button:** Spinner → green check / red X (animated)
- **Encryption Notice:** Subtle badge "Encrypted at rest (Fernet/AES-256)"

### Trading Defaults Section
- **Grid Layout:** 2-column form (Entry Time, Exit Time, Expiry Mode, Lot Size, Leverage, Margin Mode)
- **Time Inputs:** Custom time picker (15-min steps, IST timezone)
- **Validation:** Inline, debounced 300ms

### Balance Protection Section (Critical)
```
┌─────────────────────────────────────────────────────────────────┐
│  HARD LOSS LIMIT                                                │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  Max Combined Loss (USD)  [  50  ]  [Enable]              │  │
│  │  ─────────────────────────────────────────────────────    │  │
│  │  Checked every 250ms • L2 order book walk • 30% quota    │  │
│  └───────────────────────────────────────────────────────────┘  │
├─────────────────────────────────────────────────────────────────┤
│  PORTFOLIO TRAILING STOP-LOSS                                   │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  [☐] Enable Trailing SL                                   │  │
│  │  Activation Profit (USD)    [  15  ]  Unit: [USD ▼]       │  │
│  │  Trailing Offset (USD)      [  10  ]  Unit: [USD ▼]       │  │
│  │  [☐] Disable TP when Trailing Active                      │  │
│  └───────────────────────────────────────────────────────────┘  │
├─────────────────────────────────────────────────────────────────┤
│  BREAKEVEN LOCK                                                 │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  [☐] Enable Breakeven Lock                                │  │
│  │  Activation (USD)           [  2   ]  Unit: [USD ▼]       │  │
│  │  Buffer Above Fees (USD)    [  1   ]                      │  │
│  └───────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```
- **Visual Feedback:** 
  - When enabled: Card border `--color-accent`, subtle glow
  - Unit selector changes: Input label updates live
  - Help tooltips on hover (fade-in 150ms)

### SMTP / Digests Section
- **SMTP Form:** Host, Port, User, Password (masked), From, TLS toggle
- **Test Email:** Button → sending spinner → toast result
- **Digest Schedule:** Interval input (5min–7days) + "Send Now" button
- **Animation:** Digest interval input has unit toggle (min/hours/days)

### NVIDIA NIM Section
```
┌─────────────────────────────────────────────────────────────────┐
│  API Key              [********************]  [Show] [Verify]   │
│  Model                [nemotron-3.5-bolt-e4b ▼]                 │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  Available Models (from NVIDIA catalog)                   │  │
│  │  • nemotron-3.5-bolt-e4b (Fastest) ✓                     │  │
│  │  • nemotron-3-ultra-550b-a55b (Flagship)                 │  │
│  │  • mistral-large-4-1t-a52b (Reasoning)                   │  │
│  │  • kimi-k3.1-pro (Long Context)                          │  │
│  └───────────────────────────────────────────────────────────┘  │
│  [Save] [Remove]                                                │
└─────────────────────────────────────────────────────────────────┘
```
- **Model Dropdown:** Searchable, shows category badges (Fastest, Flagship, Reasoning, etc.)
- **Verify:** Tests key with 1-token call, shows latency

### Security Section
- **Password Change:** Current / New / Confirm (strength meter)
- **2FA:** Google Authenticator / SMS (if implemented)
- **Session Management:** Active sessions list with "Revoke" buttons
- **OAuth:** Google / Supabase link buttons (animated connection state)

### Appearance Section
- **Theme:** Light / Dark / System (radio cards with preview)
- **Density:** Compact / Standard / Spacious (affects `--space-*` tokens)
- **Animations:** Full / Reduced / None (respects `prefers-reduced-motion`)
- **Font:** Fira Code/Fira Sans (fixed) — show preview

---

## Motion Specifications

### Section Transitions
```js
// Nav item click → content panel cross-fade
gsap.fromTo('.settings-section', 
  { opacity: 0, x: 16 }, 
  { opacity: 1, x: 0, duration: 0.25, ease: 'power2.out' }
);

// Form field validation
gsap.fromTo('.field-error', 
  { opacity: 0, y: -8 }, 
  { opacity: 1, y: 0, duration: 0.15, ease: 'power2.out' }
);
gsap.to('.field-error', { 
  opacity: 0, y: -8, duration: 0.15, delay: 3000, ease: 'power2.in' 
});

// Toggle switch
gsap.to('.toggle-thumb', { 
  x: isOn ? 24 : 0, duration: 0.2, ease: 'power2.out' 
});
gsap.to('.toggle-track', { 
  backgroundColor: isOn ? '#22C55E' : '#334155', duration: 0.2 
});
```

### API Key Test
```js
// Test button pressed
gsap.to('.test-btn .spinner', { rotation: 360, duration: 0.8, repeat: -1 });
// Success
gsap.to('.test-btn .spinner', { opacity: 0, scale: 0, duration: 0.2 });
gsap.fromTo('.test-btn .success', { drawSVG: '0%' }, { drawSVG: '100%', duration: 0.4 });
// Failure
gsap.to('.test-btn', { x: [-8, 8, -8, 8, 0], duration: 0.4, ease: 'power2.out' });
gsap.fromTo('.test-btn .error', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.2 });
```

### Theme Change
```js
// Theme selector click
gsap.to('html', { 
  // CSS variables transition handled by browser
  // Add class for visual feedback
  onStart: () => document.documentElement.classList.add('theme-transitioning'),
  onComplete: () => document.documentElement.classList.remove('theme-transitioning')
});
```

---

## Color Overrides

| Role | Hex | Usage |
|------|-----|-------|
| `--color-protection-enabled` | `rgba(34,197,94,0.15)` | Protection card bg when enabled |
| `--color-protection-border` | `#22C55E` | Protection card border when enabled |
| `--color-api-connected` | `#22C55E` | Connected status dot |
| `--color-api-disconnected` | `#94A3B8` | Disconnected status dot |
| `--color-api-error` | `#EF4444` | Error status dot |
| `--color-toggle-on` | `#22C55E` | Toggle track on |
| `--color-toggle-off` | `#334155` | Toggle track off |

---

## Accessibility
- **Focus Management:** Nav rail focus visible; section heading announced on switch
- **Form Labels:** All inputs have explicit `<label for>` or `aria-label`
- **Error Messages:** `aria-describedby` linking to error element
- **Live Regions:** Test results, save confirmations (`aria-live="polite"`)
- **Keyboard:** 
  - `Tab`/`Shift+Tab` through nav and form
  - `Enter`/`Space` on toggles, buttons
  - `Escape` closes dropdowns/modals
- **Screen Reader:** 
  - Protection settings: "Max loss limit 50 dollars, enabled"
  - API key fields: "API key, password field, currently hidden"