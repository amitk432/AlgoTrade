/** Per-underlying labels for the shared straddle backtest UI (BTC is the reference page). */
export interface StraddleAsset {
  code: "BTC" | "XAUT";
  /** Display name and position unit; the UI says Gold, never the XAUT ticker. */
  label: string;
  unit: string;
  settlementIst: string;
  unitsPerLot: number;
  csvPrefix: string;
}

export const BTC_ASSET: StraddleAsset = { code: "BTC", label: "BTC", unit: "BTC", settlementIst: "17:30", unitsPerLot: 0.001, csvPrefix: "btc-straddle" };
export const XAUT_ASSET: StraddleAsset = { code: "XAUT", label: "Gold", unit: "oz gold", settlementIst: "21:30", unitsPerLot: 0.001, csvPrefix: "gold-options-straddle" };

export const DEFAULT_BACKTEST_CAPITAL_USD = 1000;
export const defaultLots = (symbol: StraddleAsset["code"]) => symbol === "XAUT" ? 1000 : 100;
