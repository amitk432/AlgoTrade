# Design System — Delta Research

## 1. Dark-First Trading Terminal Palette (`frontend/src/style.css`)
| Token | Dark Theme | Light Theme | Usage |
| :--- | :--- | :--- | :--- |
| `--bg` | `#080D16` | `#F1F5F9` | Application canvas |
| `--sidebar` | `#0D1420` | `#FFFFFF` | Collapsible navigation rail |
| `--surface` | `#111B2A` | `#FFFFFF` | Cards, panels, modals |
| `--surface-2` | `#172335` | `#F8FAFC` | Elevated controls, inputs, nested rows |
| `--border` | `#263548` | `#E2E8F0` | Panel & table hairlines |
| `--text` | `#F1F5F9` | `#0F172A` | Primary text |
| `--text-secondary` | `#94A3B8` | `#475569` | Secondary labels & sidebar links |
| `--muted` | `#64748B` | `#64748B` | Hints & metadata |
| `--accent` | `#38BDF8` | `#0284C7` | Primary interactive accent |
| `--accent-2` | `#818CF8` | `#6366F1` | Secondary accent |
| `--gain` | `#22C55E` | `#16A34A` | Positive P&L, armed/active states |
| `--loss` | `#F87171` | `#DC2626` | Negative P&L, emergency/danger actions |
| `--warn` | `#F59E0B` | `#D97706` | Paper mode & caution indicators |

## 2. Typography & Motion
- **UI Font:** `Inter` (`font-display: swap`), tabular numeric alignment (`font-variant-numeric: tabular-nums`).
- **Monospace Font:** `ui-monospace, "SF Mono", Menlo, Consolas, monospace` for prices, strikes, timestamps, and Greeks.
- **Motion:** 150ms–200ms cubic-bezier transitions for sidebar collapse, mobile drawer, notification popover, and page entry; completely disabled under `@media (prefers-reduced-motion: reduce)`.

## 3. Application Shell
- Collapsible desktop sidebar (`15.25rem` expanded / `4.25rem` collapsed) + mobile slide-over drawer (`<= 64rem`).
- Global top bar with `PAPER MODE` / `LIVE READY` indicator, Data Completeness modal trigger, In-App Notification Center popover, Theme toggle, and Account menu.
