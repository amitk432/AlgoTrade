# Delta Warm Glass

Read this guide before creating or changing any UI element, and update it in the same change when a rule changes.

Preserve the warm scene, white page heading, frosted panels and teal selection from the existing workspace. Use Inter for headings and controls. The scene base is #5b4130, the opaque surface #f8f4ef, ink #2a2521, accent #187866, gain #13805a and loss #cc3b2c.

    Delta     workspace navigation     search · controls · account
    Date
    Page title                                        Summary
    Context and actions · AI
    Metrics and working panels
    Market ticker and service state

Keep data left aligned and numeric columns right aligned. Place AI at the right edge of the header beside the date. Keep its name and icon visible on phones. Keep Settings one click away and place Health within Settings. On phones wrap actions and keep data tables locally scrollable.

## Ownership and navigation

| Surface | Backtesting on HP | Algo Trading on Oracle |
| --- | --- | --- |
| Primary tasks | Research BTC, Gold, historical MT5 and Delta Neutral strategies. Inspect results and data coverage | Monitor the terminal, operate strategies, check portfolio and risk, pair brokers |
| Settings | Identity, research preferences, AI and service health | Identity, execution defaults, exchange access, protection, alerts, MT5 connections, AI and service health |
| Strategy assistance | AI strategies with a preview and explicit form fill | AI with an explanation of the current page, without order actions |
| Critical indicators | Archive availability, simulation progress, date coverage | Live, paper or restricted mode, protection, open exposure and emergency stop |

Use the same product boundary in desktop navigation, mobile navigation, keyboard search, saved links, profile shortcuts and the API. Never imply a live broker connection based on a public quote. Keep the selected asset visible across strategy, performance and execution history. Label archived MT5 data as historical. Open broker pairing from Algo Settings. Keep Health discoverable without a separate System menu.

## Brand icon

One mark everywhere: the open white peak with the teal tick and dot. In the app use `LogoMark` or `Logo` from `frontend/src/design/Logo.tsx`. Where the background is unknown (browser tab, phone home screen, email) use it on the brown tile from `frontend/public/favicon.svg`. After changing that file, regenerate `frontend/public/icon-180.png` and `backend/app/assets/logo.png`, and update the inline copy in `deploy/oci/maintenance/index.html`.

The update page (`deploy/oci/maintenance/index.html`) is shown while a release restarts services. It must load nothing from the app, follow the saved theme, and say what happens to open positions and app stops. Never show a made-up progress percentage.

## Visual foundations

Use the tokens in `frontend/src/design/glass.css`. Page overrides belong beside the relevant styles under `frontend/src/design/pages`. Reuse the existing scene, icons, panels and buttons before adding variants.

| Role | Light | Dark |
| --- | --- | --- |
| Scene base | #5b4130 | #120c08 |
| Solid panel | #f8f4ef | #1e1813 |
| Primary text | #2a2521 | #f6efe8 |
| Supporting text | #645d56 | #b3a394 |

- Use the theme variables for foregrounds and state colors. In light mode, use #a8650a for warnings. Reserve saturated red controls for consequential actions. Distinguish losses, gains, warnings and disabled states with words, signs or icons as well as color.
- Use light glass at 62% opacity over the scene (246, 242, 237). Use strong glass at 92% (248, 244, 239) for overlays. Check contrast over both the darkest and brightest parts of the scene. Preserve the fine border and soft shadow. Give dense text a stable background.
- Keep large panels at 26px radius, smaller controls at 12px and segmented controls pill-shaped. Maintain the existing vertical rhythm from hero to metrics to detail. Use white for primary hero actions, teal for active navigation and a contrasting inset pill for the local selection.
- Inter headings use a single H1 with clamp(2.5rem, 4.4vw, 4rem), 0.98 line height and −0.05em tracking. Let long labels wrap. Use sentence case and tabular numbers for changing figures. Give each card a clear heading, value and short description.
- Keep motion brief using cubic-bezier(.22, 1, .36, 1). Respect reduced motion. Price updates must not move controls, steal focus or repeatedly announce an entire table.

## Tables

Every table uses one header theme. `frontend/src/design/glass.css` owns it (search "one header theme"). Page styles may set column widths, side padding, alignment and wrapping for a table. They must not set the header's font, color, background, border or position.

| Part | Rule |
| --- | --- |
| Header text | `--text-xs` (13px), weight 500, `--muted`, line height 1.3, .01em tracking |
| Header case | Sentence case, never uppercase: "Entry price", "SL level". Keep acronyms and names: P&L, SL / TP, CE, PE, IST, Delta |
| Header surface | Transparent with no border, 8px above and below. Rows are the glass strips beneath it |
| Pinned header | Only inside a box that scrolls by itself (`.timeline-scroll`, `.pnl-data`, `.option-chain-dialog`), on opaque `--surface` |
| Alignment | Text left, numbers right. Put `num` on both the `th` and its `td`. Header and cells share the same side padding |
| Sorting | Use `SortTh` from `components/ui/TableControls.tsx`. It looks like a plain label with an arrow. The active column uses `--accent` |
| Units and zone | Put them in brackets: "Entry (IST)", "Net P&L (USD)" |
| Accessibility | Each header has `scope="col"`. A header with no text, such as a row action column, has an `aria-label` |
| Phones | Use `mobile-cards`, with a `data-label` on each cell that matches the header. Labels use the header's size, weight, color and case |
| Combined trades | A call and a put placed together show as one row with a Straddle or Strangle badge, and the row opens to its legs. Exports keep one line per order |
| Exit reasons | Short label in a pill ("TP hit", "SL hit", "Manual close") with the full reason on hover. "Closed by API" only when no reason was recorded |
| Many columns | The last column must be fully visible at 1440px. Tighten side padding before hiding or scrolling a column |
| Long tables | Use `TablePagination`. Do not put a second vertical scroll inside a paginated table |

`frontend/tests/tableHeaders.test.ts` rejects header styling outside `glass.css` and headers with no scope or name. In browser tests call `expectTableHeaderTheme(page)` when a table is on screen. It checks the theme, the alignment with the cells and that no label is cut off.

## Interaction contracts

### Settings and MT5 setup

Keep the title and compact identity chip on one line. Show each integration once in the section list with its status dot. Put details and actions in the selected panel. On phones up to 640 px, use one section picker, keep AI beside the title and let the account menu carry the identity. Check the Save button clears the bottom bar at 375 × 815. Allow scrolling and keyboard focus on shorter devices.

In Algo Settings → MT5 accounts, use one **Connect an account** action. Replace it with the form while editing. Use two columns on desktop and one on mobile. Ask for the broker, exact server, account number and password. Reveal a broker name field only for a custom broker. Keep Save and Cancel together. Distinguish saved credentials, a paired connector and a verified connection. Show only the masked login after saving.

Open **MT5 market data** for the selected broker in Algos → MT5. Keep instrument names, interval, history and quotes there. Require explicit confirmation to change an existing feed. Disable strategy creation until the user has configured an instrument. Test cancellation, switching accounts, and rejection of edits that would invalidate a saved strategy. Keep credentials and connector tokens out of AI context and analytics.

### Number fields

Show exactly what is typed. Do not clamp, round or refill a value while someone is typing, or "1" turns into "2" and "15" into "25". Use `readNumber` and `shownNumber` from `frontend/src/utils/numberField.ts`. Let `required`, `min` and `max` stop the form from saving a bad value.

### Refresh buttons

Use `RefreshButton`. Its icon turns from the click until the data arrives and always finishes the turn. Automatic background refreshes never turn it. For another action that uses the refresh icon, add `is-spinning` to the icon while it runs.

### Live order ticket

Offer only what the running strategies use: short BTC or Gold straddles and strangles. Choose strikes from the live chain with the same ATM, OTM and ITM names as the algo form, never by product ID. Show the resolved contracts, lots and premium before submission, and repeat them in the confirmation. Clear a limit price when its contract changes. Block submission when quotes fail to refresh. Closing belongs to Positions.

### Pop-ups

Ask to discard changes only when the form differs from how it opened. An untouched form closes at once.

A click outside never closes a dialog, a pop-up or Filters. Close them with the close button, Cancel or Escape. Menus, selects, date and time pickers and header dropdowns still close on an outside click. Use `ModalBackdrop`. Keep an info pop-up to the few values needed to recognize the item. In history, a hover card shows the settings saved when the trade opened, never today's settings. It must agree with the trade's exit reason: if a breakeven or trailing stop closed the trade, show it as on. Keep the trading mode badge on solid white so it stays readable.

### Filters

Open the BTC or Gold option chain in a labelled modal with sticky column headings, highlighted ATM strike and locally scrollable prices. Preserve the underlying page position on close. Keep the algo selector inline above performance. Keep the tabs for changing views. Place secondary criteria in a compact Filters dialog with a visible summary on its trigger. Use the theme’s rounded selection tracks and inset date controls. Start and end dates are inclusive calendar days in IST. Quick ranges include today. Execution mode uses the recorded cycle, even when a strategy later switches modes. Wins and losses count closed cycles only. Copy the applied values on open. Anchor filters to the trigger without a backdrop. Include All time, Today, Last 7 days, Last 10 days and This month. Reset only the draft. Escape, close and Cancel discard changes; a click outside does nothing. Apply filters commits once. Update chart, totals and records together. For no matches, explain the active restriction and allow reset.

### AI and form changes

Use PageAction to put AI or AI strategies at the right of the shared page header. Keep the data and handlers inside the active page or form. State which asset or module the answer concerns. Provide loading, failure, retry and empty states. On replay forms show named candidates, rationale and proposed fields. Identify built-in alternatives when AI is unavailable. Apply to form changes only the previewed parameters. Preserve dates, account size and costs. The user reviews and runs the backtest separately. Never send credentials or pairing secrets as context. An answer cannot place an order, enable a connector or change a risk limit.

### Confirmation and recovery

Use a labelled alert dialog for consequential changes. Name the action, account or asset and scope. State whether existing positions remain open. Require the existing live acknowledgement before enabling trading. Do not submit on open, dismissal or an incorrect phrase. Keep the safe action reachable, prevent repeated submissions and reconcile uncertain exchange results before retrying. Never hide emergency stop behind filters. Keep the execution permission independent of the market connection indicator.

Use the shared modal backdrop and focus helper. Give icon-only controls an accessible name, show keyboard focus, constrain Tab within the overlay and restore focus on close. Keep fields labelled even when filled. Explain disabled actions beside the relevant control. Confidential values stay masked in summaries, charts, popovers and error messages when privacy mode is active.

### Financial data and latency

Include units, time zone and period wherever ambiguous. A zero is an observation. Use a dash for unavailable values. Differentiate realized and open P&L, live and simulated activity, and current and stale prices. Keep the zero line visible on signed charts and leave space for both end labels. Surface connection loss without synthesizing fills or showing expired prices as current. Load heavy graphs and AI on demand. Keep quote processing independent of research jobs.

## Responsive review and maintenance

1. Check both production modes at 1440px, 1180px, 1100px, 960px, 640px, 390px and 360px. Verify the compact header, card grid, stacking hero and phone controls at the transitions. Check both themes and browser zoom at 200%.
2. Open every changed view by URL and through navigation. Check the selected state, back navigation, sign-out and restricted routes. Verify no unrelated Settings, search entries or stale links remain.
3. Test keyboard and touch. Prefer targets of at least 44px on phones. Keep dialog actions reachable above the keyboard, allow internal scrolling and prevent document overflow. Verify long account names, negative amounts, missing data, slow responses and a disconnected feed.
4. In an isolated workspace, exercise Escape, Cancel, Reset and Apply. Assert that cancelled safety dialogs make no mutation request. Test incorrect live acknowledgement, pending requests and failed order reconciliation. Never perform destructive UI tests on a funded account.
5. Run frontend unit tests, build with VITE_APP_MODE set separately to backtesting and algo, and run the Playwright scenarios in automation-testing/tests/backtesting/split-workspaces.spec.ts alongside the affected feature suites. Review the production bundle and API surface for cross-workspace regressions.
6. When adding a feature, update this guide, the relevant shared tokens and the scenario covering the interaction in the same change. Record the mode, theme, viewport, inputs and expected result with any visual defect. Recheck the other application after shared styling changes.

### Historical replays

Keep the processing indicator visible near the bottom of the viewport. Use the theme accent, the number of processed days, sessions, snapshots or chart minutes when available, and the worker percentage. Keep queued runs at zero until processing starts. Show completion briefly, respect reduced motion and keep cancellation accessible.

MT5 uses the selected snapshot and timeframe. The middle wick must exceed the older high or low. The latest candle opens within the middle range and breaks it in the same direction by the entry buffer. The stop defaults to the opposite edge of the middle candle. A target of 2R uses twice the initial price risk. Optional EMA and RSI confirmation uses completed candles. Trailing changes the next bar’s stop and can cancel the target on activation. These settings apply to historical replay only.
