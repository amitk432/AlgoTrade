export interface Order {
  id: number;
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
}
export interface Quote {
  id: number;
  symbol: string;
  price: number;
}
export interface Strategy {
  id: number;
  name: string;
  kind: "moving_average" | "rsi" | "btc_atm_straddle";
}
export interface Job {
  job_id: string;
}
