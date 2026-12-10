/** Per-underlying labels for the shared straddle backtest UI (BTC is the reference page). */
export interface StraddleAsset {
  code: "BTC" | "XAUT";
  settlementIst: string;
  unitsPerLot: number;
  csvPrefix: string;
}

export const BTC_ASSET: StraddleAsset = { code: "BTC", settlementIst: "17:30", unitsPerLot: 0.001, csvPrefix: "btc-straddle" };
export const XAUT_ASSET: StraddleAsset = { code: "XAUT", settlementIst: "21:30", unitsPerLot: 0.001, csvPrefix: "gold-options-straddle" };
