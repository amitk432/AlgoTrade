import { buildSyntheticTrader, type SyntheticTrader } from "../factories/dataFactory";
import type { IsolatedAlgoStack, StackClients } from "../fixtures/tradingFixture";

export interface BootstrappedTrader {
  trader: SyntheticTrader;
  accessToken: string;
  userId: number;
  client: StackClients;
}

/**
 * Registers a fresh isolated synthetic trader via API + approves email verification directly
 * in the isolated SQLite test DB (since live SMTP is disabled in isolated testing),
 * then signs in to obtain a real session bearer token.
 */
export async function bootstrapVerifiedTrader(
  stack: IsolatedAlgoStack,
  prefix = "trader",
): Promise<BootstrappedTrader> {
  const trader = buildSyntheticTrader(prefix);
  const anon = await stack.newApiClient(false);

  const signupRes = await anon.auth.signup(trader.name, trader.email, trader.passphrase);
  if (signupRes.status() !== 201) {
    throw new Error(`Signup failed (${signupRes.status()}): ${await signupRes.text()}`);
  }

  // Mark email verified in the isolated QA SQLite DB with busy timeout & retry against concurrent WAL flush
  const { DatabaseSync } = await import("node:sqlite");
  let updated = false;
  for (let attempt = 0; attempt < 15 && !updated; attempt += 1) {
    const db = new DatabaseSync(stack.dbPath);
    try {
      db.exec("PRAGMA busy_timeout = 15000;");
      db.exec("PRAGMA journal_mode = WAL;");
      const result = db.prepare("UPDATE users SET email_verified = 1 WHERE email = ?").run(trader.email.toLowerCase());
      if (Number(result.changes ?? 0) === 1) {
        updated = true;
      } else {
        await new Promise((r) => setTimeout(r, 150));
      }
    } catch (err) {
      if (attempt === 14 || !String((err as Error).message).toLowerCase().includes("locked")) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 150 * Math.min(attempt + 1, 5)));
    } finally {
      db.close();
    }
  }
  if (!updated) {
    throw new Error(`Failed to mark synthetic user verified in SQLite: ${trader.email}`);
  }

  const loginData = await anon.auth.login(trader.email, trader.passphrase);
  // Ensure FastAPI's yield-dependency transaction has committed the new session row before returning
  let sessionReady = false;
  for (let i = 0; i < 15; i += 1) {
    const probe = await anon.auth.rawSession();
    if (probe.status() === 200) {
      sessionReady = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!sessionReady) {
    throw new Error(`Session token for ${trader.email} did not become readable in time`);
  }
  return {
    trader,
    accessToken: loginData.access_token,
    userId: Number(loginData.user.id ?? 0),
    client: anon,
  };
}
