import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";
import { GoldDatesResponseSchema } from "../schemas/apiSchemas";

export class GoldClient {
  constructor(private readonly api: ApiClient) {}

  async templates(): Promise<APIResponse> {
    return this.api.get("/api/gold/templates");
  }

  async dates(symbol = "XAUTUSD"): Promise<ReturnType<typeof GoldDatesResponseSchema.parse>> {
    const res = await this.api.get("/api/gold/backtest/dates", { symbol });
    return this.api.parse(res, GoldDatesResponseSchema, 200);
  }

  async rawDates(symbol = "XAUTUSD"): Promise<APIResponse> {
    return this.api.get("/api/gold/backtest/dates", { symbol });
  }

  async straddleDates(): Promise<APIResponse> {
    return this.api.get("/api/gold/options/straddle-dates");
  }

  async optionChain(): Promise<APIResponse> {
    return this.api.get("/api/gold/options/chain");
  }

  async listBacktests(): Promise<APIResponse> {
    return this.api.get("/api/gold/backtests");
  }

  async runOptionsStraddle(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/gold/options/straddle-backtest", payload);
  }

  async runFuturesBacktest(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/gold/backtest", payload);
  }
}
