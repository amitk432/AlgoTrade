import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";

export class DashboardClient {
  constructor(private readonly api: ApiClient) {}

  async ticker(): Promise<APIResponse> {
    return this.api.get("/api/dashboard/ticker");
  }

  async summary(): Promise<APIResponse> {
    return this.api.get("/api/dashboard/summary");
  }

  async aiInsights(question?: string): Promise<APIResponse> {
    return this.api.post("/api/dashboard/ai-insights", { question: question ?? null });
  }
}
