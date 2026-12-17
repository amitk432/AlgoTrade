import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";

export class PortfolioClient {
  constructor(private readonly api: ApiClient) {}

  async overview(): Promise<APIResponse> {
    return this.api.get("/api/portfolio/overview");
  }

  async active(): Promise<APIResponse> {
    return this.api.get("/api/portfolio/active");
  }

  async intraday(params?: { date?: string; symbol?: string }): Promise<APIResponse> {
    return this.api.get("/api/portfolio/intraday", params);
  }

  async history(params?: Record<string, string>): Promise<APIResponse> {
    return this.api.get("/api/portfolio/history", params);
  }

  async placeOrder(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/portfolio/orders", payload);
  }

  async placeLiveStraddle(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/portfolio/straddle", payload);
  }

  async closePosition(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/portfolio/positions/close", payload);
  }
}
