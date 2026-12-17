import { faker } from "@faker-js/faker";

export interface SyntheticTrader {
  name: string;
  email: string;
  passphrase: string;
}

export function buildSyntheticTrader(prefix = "qa"): SyntheticTrader {
  const token = faker.string.alphanumeric({ length: 8 }).toLowerCase();
  return {
    name: `${faker.person.firstName()} ${faker.person.lastName()}`,
    email: `${prefix}.${token}@example.invalid`,
    // Generated per-invocation synthetic passphrase (zero static secret literals)
    passphrase: `Qa-${faker.string.alphanumeric(10)}!9`,
  };
}

export function buildSyntheticAlgoStrategy(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  const symbol = (overrides.symbol as "BTC" | "XAUT" | undefined) ?? "BTC";
  const isGold = symbol === "XAUT";
  return {
    name: `QA ${symbol} Straddle ${faker.string.alphanumeric(5)}`,
    execution_mode: "paper",
    symbol,
    expiry_mode: "daily",
    entry_time_ist: "21:30",
    exit_time_ist: isGold ? "21:15" : "17:20",
    exit_next_day: true,
    active_days: [0, 1, 2, 3, 4, 5, 6],
    lots_per_leg: isGold ? 1000 : 100,
    leverage: 100,
    margin_mode: isGold ? "cross" : "portfolio",
    sideways_filter_enabled: true,
    max_spot_move_pct: 1.5,
    min_combined_premium_usd: 0,
    combined_stop_loss_usd: 50,
    combined_sl_unit: "percent",
    combined_take_profit_usd: 50,
    combined_tp_unit: "percent",
    trailing_sl_enabled: true,
    trailing_sl_activate_usd: 20,
    trailing_activate_unit: "percent",
    trailing_sl_offset_usd: 50,
    trailing_offset_unit: "percent",
    disable_tp_on_trailing: true,
    breakeven_enabled: true,
    move_sl_to_breakeven_usd: 20,
    breakeven_unit: "percent",
    breakeven_buffer_usd: 1.0,
    ...overrides,
  };
}

export function buildSyntheticStraddleSummaryRequest(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    start_date: "2025-11-01",
    end_date: "2025-11-07",
    entry_time: "10:00",
    exit_time: "17:20",
    weekdays: [0, 1, 2, 3, 4],
    lot_size: 100,
    initial_capital_usd: 1000,
    ...overrides,
  };
}
