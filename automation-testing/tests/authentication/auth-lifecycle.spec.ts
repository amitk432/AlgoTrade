import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { buildSyntheticTrader } from "../../src/factories/dataFactory";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { LoginPage } from "../../src/pages/loginPage";
import { DatabaseSync } from "node:sqlite";

test.describe("Authentication & Session Token Lifecycle", () => {
  test(
    "TC-AUTH-API-001 | Signup, duplicate protection, wrong OTP block, login token issuance, session check & logout revocation",
    tagCase({
      tcId: "TC-AUTH-API-001",
      reqId: "FR-1.1",
      module: "Authentication",
      priority: "P0",
      suites: ["authentication", "api", "smoke", "regression"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "auth-001");
      const anon = await stack.newApiClient(false);
      const trader = buildSyntheticTrader("auth");

      const signup = await anon.auth.signupValidated(trader.name, trader.email, trader.passphrase);
      expect(signup.status).toBe("verification_required");
      expect(JSON.stringify(signup)).not.toContain("dev_otp");

      // Wrong OTP must return 400 and never leak a token
      const badOtp = await anon.auth.verifyEmail(trader.email, "000000");
      expect(badOtp.status()).toBe(400);
      expect(await badOtp.json()).not.toHaveProperty("access_token");

      // Mark email verified in isolated QA SQLite DB (simulating verified OTP link)
      const db = new DatabaseSync(stack.dbPath);
      try {
        db.prepare("UPDATE users SET email_verified = 1 WHERE email = ?").run(trader.email.toLowerCase());
      } finally {
        db.close();
      }

      // Duplicate signup for verified account returns 409 Conflict
      const dup = await anon.auth.signup(trader.name, trader.email, trader.passphrase);
      expect(dup.status()).toBe(409);

      // Login issues session bearer token and resolves user session
      const tok1 = await anon.auth.login(trader.email, trader.passphrase);
      expect(tok1.token_type).toBe("bearer");
      const sess = await anon.auth.session();
      expect(sess.role).toBe("user");
      expect(sess.is_operator).toBe(false);
      expect(sess.user.email).toBe(trader.email);

      // Logout revokes bearer token cleanly
      expect((await anon.auth.logout()).status()).toBe(200);
      anon.raw.bearerToken = tok1.access_token;
      expect((await anon.auth.rawSession()).status()).toBe(401);

      await anon.raw.dispose();
    },
  );

  test(
    "TC-AUTH-UI-001 | Wrong credentials surface explicit UI error; valid sign-in opens workspace",
    tagCase({
      tcId: "TC-AUTH-UI-001",
      reqId: "FR-1.1",
      module: "Authentication",
      priority: "P0",
      suites: ["authentication", "ui", "negative"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "auth-ui");
      const verified = await bootstrapVerifiedTrader(stack, "authui");
      const wrong = buildSyntheticTrader("wrong");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      const login = new LoginPage(page);
      await login.open();

      await login.login(verified.trader.email, wrong.passphrase);
      await expect(page.getByText(/Invalid email or password/i)).toBeVisible();

      await login.login(verified.trader.email, verified.trader.passphrase);
      await expect(page.locator("#workspace")).toBeVisible();

      await verified.client.raw.dispose();
      await ctx.close();
    },
  );
});
