import { expect, test } from "../../src/fixtures/tradingFixture";
import { expectTableHeaderTheme } from "../../src/assertions/tableHeaders";

test("Delta Neutral menu, paused Gold paper strategy, and historical snapshot replay", async ({browser, createIsolatedStack}) => {
  const stack = await createIsolatedStack({withWeb:true});
  const context = await stack.openUiContext(browser,{width:1280,height:900});
  const page = await context.newPage();
  await page.addInitScript(token=>localStorage.setItem("auth_token",token), stack.operatorToken);
  await page.goto("/delta-neutral");
  await expect(page.getByRole("heading",{name:"Delta Neutral",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Asset",exact:true}).click();
  await page.getByRole("option",{name:"Gold options",exact:true}).click();
  await page.getByLabel("Strategy name",{exact:true}).fill("QA Gold Delta Neutral");
  await page.getByRole("button",{name:"Save paused strategy"}).click();
  await expect(page.getByText("QA Gold Delta Neutral",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Activate paper",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Historical replay"}).click();
  await page.getByRole("button",{name:"Expiry cycle",exact:true}).click();
  await page.getByRole("option",{name:"Daily (same-day)",exact:true}).click();
  await page.getByLabel("Stop loss (%)",{exact:true}).fill("30");
  await page.getByLabel("Target (% of initial premium)",{exact:true}).fill("50");
  await page.getByLabel("Start date",{exact:true}).fill("2023-01-01");
  await page.getByLabel("End date",{exact:true}).fill("2023-01-07");
  await page.getByLabel("Entry time (IST)",{exact:true}).click();
  await page.getByRole("button", {name:"22:00",exact:true}).click();
  await page.getByRole("button",{name:"Run replay"}).click();
  await expect(page.getByText("Missing historical coverage for 7 dates.",{exact:false})).toBeVisible();
  await page.getByRole("button",{name:"Historical data",exact:true}).click();
  await page.getByRole("option",{name:"Import quote snapshots",exact:true}).click();
  const ticker=(side:string,strike:number,price:number,delta:number)=>({symbol:`${side}-XAUT-${strike}-181226`,spot_price:3000,contract_value:.001,quotes:{best_bid:price,best_ask:price},greeks:{delta}});
  const snapshots=[
    {at:"2026-12-18T05:00:00Z",tickers:[ticker("C",3010,100,.25),ticker("P",2990,100,-.25)]},
    {at:"2026-12-18T05:05:00Z",tickers:[ticker("C",3010,90,.42),ticker("P",2990,30,-.08),ticker("P",3000,65,-.42)]},
    {at:"2026-12-18T16:00:00Z",tickers:[],settlement_spot:3000}
  ];
  await page.getByLabel("Historical snapshots (JSON)").setInputFiles({name:"snapshots.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(snapshots))});
  await page.getByRole("button",{name:"Run replay"}).click();
  await expect(page.getByText("1 closed · 0 incomplete · 1 adjustments",{exact:false})).toBeVisible();
  await page.locator(".dn-session-summary").first().click();
  await expect(page.getByRole("cell",{name:"premium 3x",exact:true})).toBeVisible();
  await expectTableHeaderTheme(page);
  await page.setViewportSize({width:360,height:800});
  await expect(page.getByRole("heading",{name:"Delta Neutral",exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBeTruthy();
  await context.close();
});
