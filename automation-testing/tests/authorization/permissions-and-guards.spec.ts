import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { TradingPermissionModal } from "../../src/components/tradingPermissionModal";
import { buildSyntheticAlgoStrategy } from "../../src/factories/dataFactory";

test.describe("Authorization, Trading Permission Modes & Tenant Isolation", () => {
  test(
    "TC-MODE-UI-001 | Live trading confirmation phrase gate & confirmed Read Only permission state transition",
    tagCase({
      tcId: "TC-MODE-UI-001",
      reqId: "FR-5.3",
      module: "Authorization",
      priority: "P0",
      suites: ["authorization", "trading_safety", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "mode-ui");
      const trader = await bootstrapVerifiedTrader(stack, "mode");
      const keyRes = await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");
      expect(keyRes.status(), await keyRes.text()).toBe(200);
      const modeRes = await trader.client.profile.setTradingMode("close_only");
      expect(modeRes.status(), await modeRes.text()).toBe(200);

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      await page.goto("/risk", { waitUntil: "domcontentloaded" });
      const modal = new TradingPermissionModal(page);
      await modal.openFromHeader();

      await page.getByRole("radio", { name: /Live trading on/i }).click();
      await expect(page.getByRole("button", { name: /^Enable live trading$/i })).toBeDisabled();
      await page.getByLabel(/confirm real-money trading/i).fill("wrong confirmation phrase");
      await expect(page.getByRole("button", { name: /^Enable live trading$/i })).toBeDisabled();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();

      // Switch cleanly to Read only
      await modal.openFromHeader();
      await modal.selectModeAndConfirm("Read only");
      await expect(page.getByRole("button", { name: /^READ ONLY/i })).toBeVisible();

      // Confirm DB persisted trading_mode
      const profile = await (await trader.client.profile.get()).json();
      expect(profile.trading_mode).toBe("read_only");

      await trader.client.raw.dispose();
      await ctx.close();
    },
  );

  test(
    "TC-AUTHZ-API-001 | Standard user cannot access operator-only settings routes or another user's Algo strategies",
    tagCase({
      tcId: "TC-AUTHZ-API-001",
      reqId: "NFR-4",
      module: "Authorization",
      priority: "P0",
      suites: ["authorization", "security", "api", "negative"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "authz");
      const userA = await bootstrapVerifiedTrader(stack, "usera");
      const userB = await bootstrapVerifiedTrader(stack, "userb");

      // Operator route /api/settings/delta requires operator token -> user receives 403
      const forbiddenSettings = await userA.client.system.settingsDeltaStatus();
      expect(forbiddenSettings.status()).toBe(403);

      // Operator succeeds
      const op = await stack.newApiClient(true);
      expect((await op.system.settingsDeltaStatus()).status()).toBe(200);

      // User A creates an algo; User B cannot rename or toggle it
      const algo = await userA.client.algo.create(buildSyntheticAlgoStrategy({ name: "Tenant A Algo" }));
      expect((await userB.client.algo.rename(algo.id, {name:"Wrong tenant"})).status()).toBe(404);
      expect((await userB.client.algo.toggle(algo.id)).status()).toBe(404);

      await op.raw.dispose();
      await userA.client.raw.dispose();
      await userB.client.raw.dispose();
    },
  );
});
