import { DatabaseSync } from "node:sqlite";

export interface AlgoDbRowCounts {
  users: number;
  userSessions: number;
  emailOtps: number;
  algoStrategies: number;
  algoTradeCycles: number;
  algoExecutionLogs: number;
  backtests: number;
  backtestTimelines: number;
  auditEvents: number;
}

/**
 * Pure TypeScript SQLite WAL inspector using Node 24's built-in `node:sqlite`.
 * Operates strictly on the isolated SQLite DB created inside `automation-testing/.tmp-runs/`.
 */
export class SqliteInspector {
  constructor(private readonly dbPath: string) {}

  private open(readOnly = true): DatabaseSync {
    const db = new DatabaseSync(this.dbPath, { readOnly });
    db.exec("PRAGMA busy_timeout = 15000;");
    return db;
  }

  getPragmas(): { journalMode: string; foreignKeys: number } {
    const db = this.open(true);
    try {
      const jm = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      const fk = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
      return {
        journalMode: String(jm?.journal_mode ?? ""),
        foreignKeys: Number(fk?.foreign_keys ?? 0),
      };
    } finally {
      db.close();
    }
  }

  integrityCheck(): string {
    const db = this.open(true);
    try {
      const row = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      return String(row?.integrity_check ?? "");
    } finally {
      db.close();
    }
  }

  getTableNames(): string[] {
    const db = this.open(true);
    try {
      const rows = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all() as { name: string }[];
      return rows.map((r) => r.name);
    } finally {
      db.close();
    }
  }

  getColumnNames(tableName: string): string[] {
    const db = this.open(true);
    try {
      const rows = db.prepare(`PRAGMA table_info("${tableName}")`).all() as { name: string }[];
      return rows.map((r) => r.name);
    } finally {
      db.close();
    }
  }

  getCounts(): AlgoDbRowCounts {
    const db = this.open(true);
    const scalar = (sql: string): number => {
      const row = db.prepare(sql).get() as { c: number };
      return Number(row?.c ?? 0);
    };
    try {
      return {
        users: scalar("SELECT COUNT(*) AS c FROM users"),
        userSessions: scalar("SELECT COUNT(*) AS c FROM user_sessions"),
        emailOtps: scalar("SELECT COUNT(*) AS c FROM email_otps"),
        algoStrategies: scalar("SELECT COUNT(*) AS c FROM algo_strategies"),
        algoTradeCycles: scalar("SELECT COUNT(*) AS c FROM algo_trade_cycles"),
        algoExecutionLogs: scalar("SELECT COUNT(*) AS c FROM algo_execution_logs"),
        backtests: scalar("SELECT COUNT(*) AS c FROM backtests"),
        backtestTimelines: scalar("SELECT COUNT(*) AS c FROM backtest_timelines"),
        auditEvents: scalar("SELECT COUNT(*) AS c FROM audit_events"),
      };
    } finally {
      db.close();
    }
  }

  getAuditEvents(limit = 30): Record<string, unknown>[] {
    const db = this.open(true);
    try {
      return db
        .prepare("SELECT id, event_type, summary, created_at FROM audit_events ORDER BY id DESC LIMIT ?")
        .all(limit) as Record<string, unknown>[];
    } finally {
      db.close();
    }
  }

  getUserByEmail(email: string): Record<string, unknown> | undefined {
    const db = this.open(true);
    try {
      return db.prepare("SELECT * FROM users WHERE email = ?").get(email) as Record<string, unknown> | undefined;
    } finally {
      db.close();
    }
  }
}
