import { expect, test } from '../../src/fixtures/tradingFixture';
import { expectTableHeaderTheme } from "../../src/assertions/tableHeaders";

// Browser fixture exercises the existing workspace against deterministic MT5 API responses.
// The backend unit integration suite independently exercises the real replay and persistence.
test('MT5 tab, disabled feature, fixture replay, saved run and masking', async ({ browser, createIsolatedStack }) => {
  const stack = await createIsolatedStack({ withWeb: true });
  const context = await stack.openUiContext(browser, { width: 1280, height: 900 });
  const page = await context.newPage();
  await page.addInitScript(token => localStorage.setItem('auth_token', token), stack.operatorToken);
  await page.goto('/backtesting?asset=mt5');
  await expect(page.getByRole('tab', { name: 'Futures' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('MT5 is disabled.', { exact: false })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'BTC Options' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Gold Options' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'MT5 broker' })).toHaveAttribute('aria-pressed','true');
  const result = { run_id: 'MT5-fixture', dataset_sha256: 'fixture', metrics: { net_pnl: 9.2, return_pct: 0.92, max_drawdown_pct: 0, trade_count: 1 }, equity: [[1735689600, 1000], [1735691400, 1009.2]], trades: [{symbol:'MOCK',side:'long',lots:0.1,opened:1735689600,closed:1735691400,entry:100.03,exit:100.99,gross:9.6,commission:0.4,swap:0,net:9.2,reason:'end'}], quality:{warnings:['Synthetic fixture'],partial:false,gaps:0,ambiguous_bars:0,rejected_entries:0} };
  let submitted = false;
  let finished = false;
  await page.route('**/api/backtests/mt5/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({json:{enabled:true,connector:'unknown'}});
    if (path.endsWith('/datasets')) return route.fulfill({json:[{dataset_id:'fixture',source:'synthetic',broker:'Synthetic fixture',timeframe:'M15',first:1735689600,last:1735775100,start:1735689600,end:1735776000,rows:96,gaps:0,partial:false,spec:{symbol:'MOCK',volume_min:'0.01',volume_step:'0.01',volume_max:'10',profit_currency:'USD'}}]});
    if (path.endsWith('/run')) { submitted = true; return route.fulfill({status:202,json:{job_id:'fixture',state:'queued'}}); }
    if (path.endsWith('/jobs/fixture') && !finished) return route.fulfill({json:{state:'running',progress:'42'}});
    if (path.endsWith('/jobs/fixture')) return route.fulfill({json:{state:'succeeded',run_id:'MT5-fixture'}});
    if (path.endsWith('/runs')) return route.fulfill({json:submitted?[{run_id:'MT5-fixture',title:'MOCK · hold',run_by:{name:'Workspace Operator'}}]:[]});
    if (path.endsWith('/runs/MT5-fixture')) return route.fulfill({json:result});
    return route.abort();
  });
  await page.reload();
  await expect(page.getByText('Synthetic fixture · 96 bars', { exact: false })).toBeVisible();
  for (const name of ['Trailing stop','Disable TP when trailing starts','RSI','EMA']) {
    await page.getByRole('checkbox',{name,exact:true}).check();
  }
  const request = page.waitForRequest('**/api/backtests/mt5/run');
  await page.getByRole('button', {name:'Run backtest'}).click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow','42');
  await expect(page.getByRole('progressbar')).toBeInViewport();
  finished = true;
  expect((await request).postDataJSON()).toMatchObject({strategy:'three_candle',timeframe:'M15',entry_ticks:1,stop:null,reward_r:'2',trail_r:'1',disable_tp_on_trailing:true,ema_period:20,rsi_period:14});
  await expect(page.getByRole('heading', {name:'Replay results'})).toBeVisible();
  await expect(page.getByRole('cell', {name:'MOCK',exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:'Export trades CSV'})).toBeEnabled();
  await page.getByRole('button', {name:'Open',exact:true}).click();
  await expect(page.getByRole('cell', {name:'9.20',exact:true})).toBeVisible();
  await expectTableHeaderTheme(page);
  await page.getByRole('button', {name:'Mask account balances'}).click();
  await expect(page.getByRole('button', {name:'Export trades CSV'})).toBeDisabled();
  await expect(page.getByRole('cell', {name:'9.20',exact:true})).toHaveCount(0);
  await page.getByRole('button', {name:'Mask account balances'}).click();
  await page.setViewportSize({width:360,height:800});
  await expect(page.getByRole('tab', {name:'Futures'})).toBeVisible();
  await page.getByRole('tab', {name:'BTC Options'}).click();
  await expect(page).toHaveURL(/\/backtesting$/);
  await context.close();
});
