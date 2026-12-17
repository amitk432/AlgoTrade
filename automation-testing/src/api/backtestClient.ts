import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";

export class BacktestClient {
  constructor(private readonly api: ApiClient) {}

  async completeness(): Promise<APIResponse> {
    return this.api.get("/api/backtests/completeness");
  }

  async btcDates(): Promise<APIResponse> {
    return this.api.get("/api/backtests/btc-atm-straddle/dates");
  }

  async savedList(): Promise<APIResponse> {
    return this.api.get("/api/backtests/saved");
  }

  async getSaved(id: number): Promise<APIResponse> {
    return this.api.get(`/api/backtests/saved/${id}`);
  }

  async deleteSaved(id: number): Promise<APIResponse> {
    return this.api.delete(`/api/backtests/saved/${id}`);
  }

  async enqueueBtcSummary(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/backtests/btc-atm-straddle/summary", payload);
  }

  async enqueueBtcRun(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/backtests/btc-atm-straddle", payload);
  }

  async jobStatus(jobId: string): Promise<APIResponse> {
    return this.api.get(`/api/backtests/jobs/${jobId}`);
  }
}
