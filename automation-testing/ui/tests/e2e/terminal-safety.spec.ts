import { expect, test } from "../../fixtures/test";
import { BacktestingPage } from "../../pages/BacktestingPage";

test("TC-MODE-UI-001 | Account permission selection and session recovery use confirmed, isolated state", async ({page, context}) => {
  const writes: string[] = [];
  let unavailable = false;
  const user = { id: 1, name: "Fixture trader", email: "fixture@example.invalid", timezone: "Asia/Kolkata",
    delta_configured: true, trading_mode: "close_only", operator_valid: false, preferred_currency: "USD" };
  const preview = "http://localhost:4173";
  await context.addInitScript(() => localStorage.setItem("auth_token", "local-fixture"));
  await context.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== preview) return route.abort();
    if (!url.pathname.startsWith("/api/")) return req.method() === "GET" ? route.continue() : route.abort();
    if (req.method() !== "GET") {
      writes.push(req.method() + " " + url.pathname);
      if (url.pathname === "/api/profile/trading-mode" && req.postDataJSON().mode === "read_only") {
        user.trading_mode = "read_only";
        return route.fulfill({json:{trading_mode:"read_only", previous:"close_only"}});
      }
      return route.abort();
    }
    if (url.pathname === "/api/auth/session" && !unavailable) return route.fulfill({json:{user, role:"user", is_operator:false, execution:user.trading_mode}});
    return route.fulfill({status:503,json:{detail:"Unavailable in isolation"}});
  });
  await page.goto(preview + "/risk");
  await page.getByRole("button", {name:/LIVE TRADING OFF/}).click();
  await page.getByRole("radio", {name:/Live trading on/i}).click();
  await expect(page.getByRole("button", {name:/^Enable live trading$/i})).toBeDisabled();
  await page.getByLabel(/confirm real-money trading/i).fill("wrong phrase");
  await expect(page.getByRole("button", {name:/^Enable live trading$/i})).toBeDisabled();
  await page.getByRole("button", {name:"Cancel",exact:true}).click();
  await page.getByRole("button", {name:/LIVE TRADING OFF/}).click();
  await page.getByRole("radio", {name:/Read only/i}).click();
  expect(writes).toEqual([]);
  await page.getByRole("button", {name:/^Confirm read only$/i}).click();
  await expect(page.getByRole("button", {name:"READ ONLY",exact:true})).toBeVisible();
  expect(writes).toEqual(["PUT /api/profile/trading-mode"]);
  await page.goto(preview + "/risk");
  await expect(page.getByText("Failed to load portfolio risk metrics")).toBeVisible();
  await expect(page.getByText("Combined Unrealized P&L")).toHaveCount(0);
  unavailable = true;
  await page.reload();
  await expect(page.getByRole("button", {name:"Retry connection"})).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe("local-fixture");
  unavailable = false;
  await page.getByRole("button", {name:"Retry connection"}).click();
  await expect(page.getByRole("heading",{name:"Portfolio Risk Center"})).toBeVisible();
});

test("TC-BT-UI-001 | Unified Backtesting switches between BTC and Gold cleanly and removed routes redirect", async ({page, context}) => {
  const preview = "http://localhost:4173";
  await context.addInitScript(() => localStorage.setItem("auth_token","fixture"));
  await context.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== preview) return route.abort();
    if (!url.pathname.startsWith("/api/")) return req.method() === "GET" ? route.continue() : route.abort();
    if (req.method() !== "GET") return route.abort();
    if (url.pathname === "/api/auth/session") return route.fulfill({json:{role:"user", is_operator:false, execution:"read_only",user:{name:"Fixture",trading_mode:"read_only"}}});
    if (url.pathname === "/api/backtests/saved") return route.fulfill({json:[]});
    if (url.pathname === "/api/gold/backtest/dates") return route.fulfill({json:{symbol:"XAUTUSD",snapshot_id:"s1",start_date:"2026-04-17",end_date:"2026-12-04",verified_days:232,total_days:232,timeframes:[15],instrument:null,templates:[{name:"ema_cross",title:"EMA Crossover",description:"EMA cross",params:{fast:{min:3,max:100,default:12}}}]}});
    if (url.pathname === "/api/gold/backtests") return route.fulfill({json:[]});
    return route.fulfill({status:503,json:{detail:"Fixture unavailable"}});
  });
  await page.goto(preview + "/backtesting");
  await expect(page.getByRole("tab", { name: "BTC Options" })).toHaveAttribute("aria-selected", "true");
  const backtesting = new BacktestingPage(page);
  await backtesting.selectAsset("Gold Options");
  await expect(backtesting.heading(/Gold options straddle backtest/i)).toBeVisible();
  await backtesting.selectAsset("Gold Futures");
  await expect(backtesting.heading(/Gold Futures Candle Backtest/)).toBeVisible();
  await page.goto(preview + "/journal");
  await page.waitForURL(`${preview}/`);
});

test("TC-GOLD-UI-001 | Gold Options straddle backtest and unified Algo & Paper Trading support BTC & Gold Options", async ({page, context}) => {
  const preview = "http://localhost:4173";
  const createdAlgos: Record<string, unknown>[] = [];
  const xautPreview = {
    symbol: "XAUT",
    spot_usd: 3728.4,
    settlement_ist: "21:30 IST",
    contract_count: 106,
    expiries: ["2026-12-07", "2026-12-08"],
    active_expiry: "2026-12-07",
    atm: {
      expiry_date: "2026-12-07",
      strike: 3730,
      combined_mark_usd: 38.2,
      combined_bid_usd: 37.5,
      credit_100_lots_usd: 3.82,
      est_fee_100_lots_usd: 0.13,
      call: { product_id: 169793, symbol: "C-XAUT-3730-071226", strike_price: 3730, mark_price: 18.9, best_bid: 18.5, best_ask: 19.3, mark_iv: 36.2, delta: 0.5, tick_size: 0.01, contract_value: 0.001 },
      put: { product_id: 169784, symbol: "P-XAUT-3730-071226", strike_price: 3730, mark_price: 19.3, best_bid: 19.0, best_ask: 19.6, mark_iv: 36.8, delta: -0.5, tick_size: 0.01, contract_value: 0.001 },
    },
    chain: [
      {
        strike: 3730,
        call: { product_id: 169793, symbol: "C-XAUT-3730-071226", strike_price: 3730, mark_price: 18.9, best_bid: 18.5, best_ask: 19.3, mark_iv: 36.2, delta: 0.5, tick_size: 0.01, contract_value: 0.001 },
        put: { product_id: 169784, symbol: "P-XAUT-3730-071226", strike_price: 3730, mark_price: 19.3, best_bid: 19.0, best_ask: 19.6, mark_iv: 36.8, delta: -0.5, tick_size: 0.01, contract_value: 0.001 },
      },
    ],
    fetched_at_utc: "2026-12-07T06:00:00Z",
  };
  const goldStraddleRun = {
    symbol: "XAUT",
    resolution: "5m",
    settlement_ist: "21:30 IST",
    requested_sessions: 3,
    traded_sessions: 2,
    skipped_sessions: 1,
    skipped_dates: [{ date: "2026-12-06", reason: "no_option_candles" }],
    initial_capital_usd: 1000,
    ending_equity_usd: 1018.5,
    capital_return_pct: "1.85",
    gross_pnl_usd: "19.20",
    net_pnl_usd: "18.50",
    gross_pnl_inr: "1632.00",
    net_pnl_inr: "1572.50",
    max_drawdown_usd: "-2.10",
    win_rate_pct: 100,
    wins: 2,
    losses: 0,
    sharpe_ratio: 4.2,
    exit_counts: { scheduled_exit: 2 },
    equity_curve: [
      { date: "2026-12-04", pnl_usd: 9.0, cumulative_pnl_usd: 9.0, equity_usd: 1009.0 },
      { date: "2026-12-05", pnl_usd: 9.5, cumulative_pnl_usd: 18.5, equity_usd: 1018.5 },
    ],
    trades: [
      {
        date: "2026-12-04",
        strike: "3730",
        spot_at_entry: "3729.50",
        spot_at_exit: "3731.00",
        holding_minutes: 360,
        exit_reason: "scheduled_exit",
        ce: { symbol: "C-XAUT-3730-041226", entry_ist: "2026-12-04T10:00+05:30", entry_price: "19.0", exit_ist: "2026-12-04T21:15+05:30", exit_price: "10.0" },
        pe: { symbol: "P-XAUT-3730-041226", entry_ist: "2026-12-04T10:00+05:30", entry_price: "19.0", exit_ist: "2026-12-04T21:15+05:30", exit_price: "18.5" },
        combined_entry_price_usd: "38.00",
        gross_pnl_usd: "9.50",
        costs_usd: "0.50",
        net_pnl_usd: "9.00",
        gross_pnl_inr: "807.50",
        net_pnl_inr: "765.00",
        return_pct: "0.90",
        timeline: [
          { time_ist: "2026-12-04T10:00+05:30", btc_spot: 3729.5, call_price: 19, put_price: 19, combined_premium: 38, pnl_usd: 0, status: "entry" },
          { time_ist: "2026-12-04T21:15+05:30", btc_spot: 3731.0, call_price: 10, put_price: 18.5, combined_premium: 28.5, pnl_usd: 9, status: "scheduled_exit" },
        ],
      },
    ],
  };

  await context.addInitScript(() => localStorage.setItem("auth_token", "fixture"));
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== preview) return route.abort();
    if (!url.pathname.startsWith("/api/")) return req.method() === "GET" ? route.continue() : route.abort();
    if (req.method() === "POST" && url.pathname === "/api/gold/options/straddle-backtest") {
      return route.fulfill({ json: goldStraddleRun });
    }
    if (req.method() === "POST" && url.pathname === "/api/algos") {
      const body = req.postDataJSON() as Record<string, unknown>;
      const row = {
        id: createdAlgos.length + 1,
        ...body,
        is_active: false,
        last_status: "saved",
        last_message: "Saved",
        total_runs: 0,
        total_pnl_usd: 0,
        stats: { total_cycles: 0, closed_cycles: 0, open_cycles: 0, wins: 0, losses: 0, win_rate_pct: null, gross_pnl_usd: 0, fees_usd: 0, net_pnl_usd: 0, best_cycle_usd: null, worst_cycle_usd: null, equity_curve: [] },
      };
      createdAlgos.push(row);
      return route.fulfill({ status: 201, json: row });
    }
    if (req.method() !== "GET") return route.abort();
    if (url.pathname === "/api/auth/session") return route.fulfill({ json: { role: "user", is_operator: false, execution: "close_only", user: { name: "Fixture" } } });
    if (url.pathname === "/api/gold/options/straddle-dates") return route.fulfill({ json: { symbol: "XAUT", start_date: "2026-11-07", end_date: "2026-12-07", settlement_ist: "21:30 IST", live_contracts: 106, spot_usd: 3728.4 } });
    if (url.pathname === "/api/gold/options/chain" || url.pathname === "/api/algos/options-preview") return route.fulfill({ json: xautPreview });
    if (url.pathname === "/api/algos") {
      return route.fulfill({
        json: {
          algos: createdAlgos,
          cycles: [],
          main_chart: [],
          performance: { total_cycles: 0, closed_cycles: 0, wins: 0, losses: 0, win_rate_pct: null, total_net_pnl_usd: 0 },
          logs: [],
        },
      });
    }
    return route.fulfill({ status: 503, json: { detail: "Fixture unavailable" } });
  });

  await page.goto(preview + "/backtesting?asset=gold-options");
  await expect(page.getByRole("definition").filter({ hasText: /\$3,728\.4/ })).toBeVisible();
  await page.getByRole("button", { name: "Run backtest" }).click();
  await expect(page.getByRole("heading", { name: "Backtest summary" })).toBeVisible();
  const replay = page.getByRole("dialog", { name: /^Trade Process/ });
  await expect(replay).toHaveCount(0);
  await page.getByRole("button", { name: "Process" }).click();
  const exit = replay.getByRole("row", { name: /21:15.*Scheduled exit/ });
  await expect(exit.getByRole("cell", { name: /\+\$9\.00/ })).toBeVisible();
  await expect(replay.getByRole("button", { name: "Export 5m CSV" })).toBeEnabled();
  await page.keyboard.press("Escape");

  await page.goto(preview + "/algo-trade?asset=gold");
  await expect(page.getByText(/No Gold \(XAUTUSD\) Paper Algos|Paper Only · no live Gold orders/)).toHaveCount(0);
  await page.getByRole("button", { name: /^Option chain/ }).click();
  await expect(page.getByRole("heading", { name: "Gold option chain" })).toBeVisible();
  await page.getByRole("button", { name: /New Gold Options Algo/ }).click();
  await page.getByRole("button", { name: "Save Algo Strategy" }).click();
  await expect.poll(() => createdAlgos.length).toBe(1);
  expect(createdAlgos[0]).toMatchObject({ execution_mode: "paper", is_active: false, symbol: "XAUT", margin_mode: "cross" });
});

test("TC-ORDER-UI-001 | Close Only gates manual exposure and a lost order response requires reconciliation", async ({page,context}) => {
  const origin="http://localhost:4173";
  const orders: boolean[]=[];
  await context.addInitScript(() => localStorage.setItem("auth_token","fixture"));
  await context.route("**/*", route => {
    const req=route.request(), url=new URL(req.url());
    if(url.origin!==origin) return route.abort();
    if(!url.pathname.startsWith("/api/")) return req.method()==="GET"?route.continue():route.abort();
    if(req.method()!=="GET"){
      if(url.pathname==="/api/portfolio/orders") orders.push(req.postDataJSON().reduce_only);
      return route.abort();
    }
    if(url.pathname==="/api/auth/session") return route.fulfill({json:{user:{name:"Fixture",delta_configured:true,trading_mode:"close_only"},role:"user",execution:"close_only"}});
    if(url.pathname==="/api/portfolio/active") return route.fulfill({json:{positions:[],open_orders:[],btc_spot_usd:null,xaut_spot_usd:null}});
    return route.fulfill({status:503,json:{detail:"Local fixture"}});
  });
  await page.goto(origin+"/portfolio/active");
  await page.getByRole("button",{name:"Order ticket",exact:true}).click();
  const submit=page.getByRole("button",{name:"Submit Live Order"});
  await expect(submit).toBeDisabled();
  await page.getByLabel("Reduce-only").check();
  await page.getByLabel("Or Product ID").fill("1");
  await page.getByLabel("Limit Price (USD)").fill("1");
  const confirmation = page.getByRole("alertdialog", { name: "Submit Live Order to Delta Exchange" });
  await submit.click();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(orders).toEqual([]);
  await submit.click();
  await confirmation.getByRole("button", { name: "Submit SELL Order" }).click();
  await expect(page.getByText(/Order outcome unconfirmed/)).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(orders).toEqual([true]);
});

test("TC-DASH-UI-001 | Dashboard asset filter, modal focus return, and 360px header remain accessible", async ({ page, context }) => {
  const preview = "http://localhost:4173";
  await context.addInitScript(() => localStorage.setItem("auth_token", "local-fixture"));
  await context.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== preview) return route.abort();
    if (!url.pathname.startsWith("/api/")) return req.method() === "GET" ? route.continue() : route.abort();
    if (req.method() !== "GET") return route.abort();
    if (url.pathname === "/api/auth/session") {
      return route.fulfill({
        json: {
          role: "user",
          is_operator: false,
          execution: "close_only",
          user: { id: 1, name: "Amit Kumar", email: "fixture@example.invalid", timezone: "Asia/Kolkata", trading_mode: "close_only", delta_configured: false },
        },
      });
    }
    if (url.pathname === "/api/dashboard/summary") {
      return route.fulfill({
        json: {
          profile: { id: 1, name: "Amit Kumar", timezone: "Asia/Kolkata", delta_configured: false, trading_mode: "close_only" },
          delta_active: false,
          delta_error: null,
          account_snapshot: { total_balance_usd: null, available_balance_usd: null, blocked_margin_usd: null, unrealized_pnl_usd: 0, open_positions_count: 0 },
          active_positions: [],
          sideways_market: { btc_spot_usd: 53000, recent_move_pct: 0.4, is_sideways: true, atm_strike: 53000, atm_straddle_mark_usd: 1500, samples: 12 },
          trade_stats: { total_saved_trades: 0, sampled_trades: 0, wins: 0, losses: 0, win_rate_pct: null, gross_pnl_usd: 0, fees_usd: 0, net_pnl_usd: 0, recent_trades: [] },
          algo_summary: { total_algos: 0, active_algos: 0, trailing_sl_active: false, active_list: [] },
          backtests_count: 0,
        },
      });
    }
    if (url.pathname === "/api/gold/backtests") return route.fulfill({ json: [] });
    if (url.pathname === "/api/gold/options/chain") return route.fulfill({ json: { symbol: "XAUT", spot_usd: 3728, settlement_ist: "21:30 IST", contract_count: 106, expiries: ["2026-12-07"], active_expiry: "2026-12-07", atm: { expiry_date: "2026-12-07", strike: 3730, combined_mark_usd: 38.2, combined_bid_usd: 37.5, credit_100_lots_usd: 3.82, est_fee_100_lots_usd: 0.13, call: null, put: null }, chain: [], fetched_at_utc: "2026-12-07T06:00:00Z" } });
    if (url.pathname === "/api/algos") return route.fulfill({ json: { algos: [], cycles: [], main_chart: [], performance: { total_cycles: 0, closed_cycles: 0, wins: 0, losses: 0, win_rate_pct: null, total_net_pnl_usd: 0 }, logs: [] } });
    return route.fulfill({ status: 503, json: { detail: "Fixture unavailable" } });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(preview + "/dashboard");
  await expect(page.getByRole("button", { name: /^Theme: / })).toHaveCount(1);
  const monitor = page.getByRole("group", { name: "Market" });
  await expect(page.getByRole("heading", { name: /BTC sideways/i })).toBeVisible();
  await monitor.getByRole("button", { name: "Gold" }).click();
  await expect(page.getByRole("heading", { name: /Gold monitor/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /BTC sideways/i })).toHaveCount(0);
  await monitor.getByRole("button", { name: "BTC" }).click();
  await expect(page.getByRole("heading", { name: /BTC sideways/i })).toBeVisible();

  const opener = page.getByRole("button", { name: "Inspect archive coverage" });
  await opener.focus();
  await opener.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).not.toContainText(/Delta Ticks|Deribit|1m Candles|Hybrid/i);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();

  await page.setViewportSize({ width: 360, height: 800 });
  const profileBox = await page.getByRole("button", { name: "Account and API key settings" }).boundingBox();
  expect(profileBox).not.toBeNull();
  expect((profileBox?.x ?? 0) + (profileBox?.width ?? 0)).toBeLessThanOrEqual(360);
});

test("TC-PORT-UI-001 | Portfolio workspaces expose the ledger, order ticket, and risk scenarios for a populated account", async ({ page, context }) => {
  const origin = "http://localhost:4173";
  const position = {
    symbol: "C-BTC-75000-041226", product_id: 11, side: "long", contract_type: "call_options",
    size: 2, abs_size: 2, entry_price: 100, mark_price: 120, spot_price: 75000,
    unrealized_pnl_usd: 4, realized_pnl_usd: 0, margin_usd: 10, contract_value: 0.001,
    expiry_date: "2026-12-04", greeks: { delta: 0.5, gamma: 0.001, theta: -1, vega: 1 },
  };
  const overview = {
    btc_spot_usd: 75000, positions: [position], net_greeks: position.greeks,
    summary: { margin_utilization_pct: 1, total_balance_usd: 1000, available_balance_usd: 990,
      blocked_margin_usd: 10, open_positions_count: 1, open_orders_count: 0, orders_sampled: 1, fills_sampled: 1 },
    daily_ledger: [{ date: "2026-12-03", opening_balance_usd: 990, closing_balance_usd: 1000,
      trade_count: 1, net_pnl_usd: 10, trades: [] }],
    balances: [{ asset_symbol: "USD", balance_usd: 1000, available_balance: 990 }],
    charts: { equity_curve: [], daily_pnl: [], by_contract_type: [] },
  };
  const responses: Record<string, unknown> = {
    "/api/auth/session": { user: { name: "Fixture", delta_configured: true, trading_mode: "read_only" }, execution: "read_only" },
    "/api/portfolio/overview": overview,
    "/api/portfolio/active": { positions: [position], open_orders: [], btc_spot_usd: 75000 },
  };
  await context.addInitScript(() => localStorage.setItem("auth_token", "fixture"));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    return url.pathname in responses ? route.fulfill({ json: responses[url.pathname] }) :
      route.fulfill({ status: 503, json: { detail: "Unavailable in fixture" } });
  });
  await page.goto(origin + "/portfolio");
  await page.getByRole("button", { name: "Daily ledger", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Day-Wise Account Balance/ })).toBeVisible();
  await page.getByRole("button", { name: "Wallets & contracts" }).click();
  await expect(page.getByRole("heading", { name: /Wallet Balances/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("button", { name: "Daily ledger", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.goto(origin + "/portfolio/active");
  await expect(page.getByRole("heading", { name: "Active Positions (1)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit Live Order" })).toHaveCount(0);
  await page.getByRole("button", { name: "Order ticket", exact: true }).click();
  await expect(page.getByRole("button", { name: "Submit Live Order" })).toBeDisabled();
  await page.goto(origin + "/risk");
  await expect(page.getByRole("heading", { name: "Exposure by Expiry" })).toBeVisible();
  await page.getByRole("button", { name: "Stress scenarios" }).click();
  await expect(page.getByRole("heading", { name: "BTC Spot Shock Scenarios" })).toBeVisible();
});
