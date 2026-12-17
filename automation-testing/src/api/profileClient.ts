import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";

export class ProfileClient {
  constructor(private readonly api: ApiClient) {}

  async get(): Promise<APIResponse> {
    return this.api.get("/api/profile");
  }

  async update(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.put("/api/profile", payload);
  }

  async setTradingMode(mode: "read_only" | "close_only" | "live", confirmation?: string): Promise<APIResponse> {
    return this.api.put("/api/profile/trading-mode", { mode, confirmation });
  }

  async getMarginMode(): Promise<APIResponse> {
    return this.api.get("/api/profile/margin-mode");
  }

  async setMarginMode(marginMode: "portfolio" | "cross" | "isolated"): Promise<APIResponse> {
    return this.api.put("/api/profile/margin-mode", { margin_mode: marginMode });
  }

  async setDeltaKey(apiKey: string, apiSecret: string): Promise<APIResponse> {
    return this.api.put("/api/profile/delta-key", { api_key: apiKey, api_secret: apiSecret });
  }

  async deleteDeltaKey(): Promise<APIResponse> {
    return this.api.delete("/api/profile/delta-key");
  }

  async setNvidiaNim(apiKey: string, model = "nvidia/nemotron-3.5-bolt-e4b"): Promise<APIResponse> {
    return this.api.put("/api/profile/nvidia-nim", { api_key: apiKey, model });
  }

  async deleteNvidiaNim(): Promise<APIResponse> {
    return this.api.delete("/api/profile/nvidia-nim");
  }

  async updateEmailAlerts(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.put("/api/profile/email-alerts", payload);
  }
}
