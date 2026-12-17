import { expect, test } from "../../src/fixtures/tradingFixture";
import { REPO_ROOT } from "../../src/core/environmentGuard";
import { tagCase } from "../../src/core/testMeta";
import fs from "node:fs";
import path from "node:path";

test.describe("SQLite WAL Integrity, Table Schema & Historical DuckDB Archive Verification", () => {
  test(
    "TC-DB-001 | Isolated SQLite enables WAL mode, passes integrity_check, retains email alerts & drops legacy SMTP columns",
    tagCase({
      tcId: "TC-DB-001",
      reqId: "BR-DB-01",
      module: "Database",
      priority: "P0",
      suites: ["database", "integration", "positive"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "db-wal");
      const db = stack.sqlite();

      expect(db.getPragmas().journalMode.toLowerCase()).toBe("wal");
      expect(db.integrityCheck()).toBe("ok");

      const tables = db.getTableNames();
      for (const expectedTable of [
        "users",
        "user_sessions",
        "email_otps",
        "algo_strategies",
        "algo_trade_cycles",
        "algo_execution_logs",
        "backtests",
        "backtest_timelines",
        "audit_events",
      ]) {
        expect(tables, `Missing table ${expectedTable}`).toContain(expectedTable);
      }

      const userCols = new Set(db.getColumnNames("users"));
      for (const requiredCol of ["email", "smtp_enabled", "digest_time_ist", "delta_key_encrypted"]) {
        expect(userCols.has(requiredCol), `Missing column ${requiredCol}`).toBe(true);
      }
      for (const retiredCol of ["smtp_host", "smtp_password_encrypted", "smtp_user"]) {
        expect(userCols.has(retiredCol), `Retired credential column leaked back: ${retiredCol}`).toBe(false);
      }
    },
  );

  test(
    "TC-DB-002 | Read-only DuckDB & completeness report archives satisfy non-zero tick & bar schema when mounted",
    tagCase({
      tcId: "TC-DB-002",
      reqId: "NFR-3",
      module: "Database",
      priority: "P1",
      suites: ["database", "historical_fidelity"],
    }),
    async () => {
      const completenessPath = path.join(REPO_ROOT, "options-data", "completeness_report.json");
      test.skip(!fs.existsSync(completenessPath), "Full options-data archive not mounted in this environment");
      const data = JSON.parse(fs.readFileSync(completenessPath, "utf8")) as {
        total_real_option_ticks: number;
        total_1m_bars: number;
      };
      expect(data.total_real_option_ticks).toBeGreaterThan(0);
      expect(data.total_1m_bars).toBeGreaterThan(0);
    },
  );
});
