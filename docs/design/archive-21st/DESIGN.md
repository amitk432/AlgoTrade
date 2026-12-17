# Delta Research Terminal

BTC options research (straddle replays, reports, parameter sweeps), an imported options tick archive, and a paper-trading simulator.

## Direction

A quiet, dense research workstation: neutral surfaces, one blue accent, green/red reserved for P&L and order side, Inter with tabular numbers. Data gets the width; decoration gets none.

## Information architecture

Top bar with six sections. Related routes are tabs of one section, and every original URL still works:

| Section | Tabs / routes |
| --- | --- |
| Overview | `/` |
| Backtesting | `?strategy=result` Straddle replay (default), `btc-atm-straddle` Straddle report, `automations` Parameter sweep, `saved` Saved strategy |
| Markets | `/markets` Quotes, `/btc-options` BTC options archive |
| Strategies | `/strategies` |
| Paper trading | `/orders`, `/positions`, `/trades` (order ticket on every tab) |
| Settings | `/settings` Access, `/users` Accounts |

## Rules

- All tokens and component styles live in `src/style.css` (tokens at the top, light + `[data-color="dark"]`). No hard-coded colors in components; charts use `var(--accent|--gain|--loss|--muted|--border)`.
- App shell renders the `h1` and section tabs; pages render only panels. Panels are flat (1px border, no shadow) and never nested.
- Straddle Replay and Straddle Report use horizontal filters above full-width results. Controls wrap on smaller screens.
- Parameter sweep and saved strategy backtests use the workbench with a sticky configuration panel at desktop widths.
- Headline KPIs first; secondary statistics behind a `<details>` disclosure.
- One primary button per area; others are `.secondary`, `.ghost`, or `.danger`.
- Native controls first (`type="date"`, `type="time"`, radios for side, `<dialog>` for confirmation).
- Every data region has loading, empty, error, and permission states via `DataState` / `DataError`.
- System / Light / Dark themes; reduced motion respected; 44px controls on coarse pointers.
