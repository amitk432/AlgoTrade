import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { ProfilePage } from "../../src/pages/profilePage";

test.describe("Profile Settings, Encrypted Credentials, Trading Mode & Alert Controls", () => {
  test(
    "TC-SET-001 | Profile updates defaults cleanly and never exposes plaintext API secrets in responses",
    tagCase({
      tcId: "TC-SET-001",
      reqId: "FR-7.1",
      module: "Settings",
      priority: "P0",
      suites: ["settings", "security", "api"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "set-api");
      const trader = await bootstrapVerifiedTrader(stack, "set");

      const upd = await trader.client.profile.update({
        preferred_currency: "INR",
        default_lot_size: 200,
        default_capital_usd: 2500,
      });
      expect(upd.status()).toBe(200);
      const bodyText = await upd.text();
      expect(bodyText).not.toContain("delta_api_secret");
      expect(bodyText).not.toContain("nvidia_api_key");

      // Attach & verify Delta India key against MockExchangeAndNimServer!
      const putKey = await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");
      expect(putKey.status()).toBe(200);
      const keyState = await (await trader.client.profile.get()).json();
      expect(keyState.delta_configured).toBe(true);
      expect(JSON.stringify(keyState)).not.toContain("qaMockDeltaSecret001");

      await trader.client.profile.setTradingMode("live", "ENABLE LIVE TRADING");
      const updated = await (await trader.client.profile.get()).json();
      expect(updated.trading_mode).toBe("live");

      expect((await trader.client.profile.deleteDeltaKey()).status()).toBe(200);
      await trader.client.raw.dispose();
    },
  );

  test(
    "TC-SET-UI-001 | Profile Settings UI switches between Trading Defaults, Exchange Connection & Protection sections",
    tagCase({
      tcId: "TC-SET-UI-001",
      reqId: "FR-7.1",
      module: "Settings",
      priority: "P1",
      suites: ["settings", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "set-ui");
      const trader = await bootstrapVerifiedTrader(stack, "setui");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      const profile = new ProfilePage(page);
      await profile.goto("/profile");
      await profile.selectSection(/Balance protection/i);
      await expect(page.getByText(/Max Combined Loss Limit/i)).toBeVisible();

      await profile.selectSection(/Delta Exchange API/i);
      await expect(page.getByPlaceholder(/Paste Delta India API key/i)).toBeVisible();

      // Automatic 50% SL / TP: off by default, saved once the user turns it on.
      await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");
      const saved = async () => (await trader.client.profile.get()).json();
      await expect.poll(async () => (await saved()).delta_configured).toBe(true);
      await page.reload();
      await profile.selectSection(/Balance protection/i);
      const auto = page.getByRole("checkbox", { name: /automatic 50% SL \/ TP/i });
      await expect(auto).not.toBeChecked();
      await auto.check();
      await page.getByRole("button", { name: "Save protection settings" }).click();
      await page.getByRole("button", { name: "Save Risk Rules" }).click();
      await expect.poll(async () => (await saved()).default_sl_tp_enabled).toBe(true);

      await profile.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
