import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";
import { HealthResponseSchema, OpenApiDocumentSchema } from "../schemas/apiSchemas";

export class SystemClient {
  constructor(private readonly api: ApiClient) {}

  async health(): Promise<APIResponse> {
    return this.api.request("GET", "/api/health", { includeAuth: false });
  }

  async healthValidated(): Promise<ReturnType<typeof HealthResponseSchema.parse>> {
    const res = await this.health();
    return this.api.parse(res, HealthResponseSchema, 200);
  }

  async rootHealth(): Promise<APIResponse> {
    return this.api.request("GET", "/health", { includeAuth: false });
  }

  async openapi(): Promise<ReturnType<typeof OpenApiDocumentSchema.parse>> {
    const res = await this.api.request("GET", "/openapi.json", { includeAuth: false });
    return this.api.parse(res, OpenApiDocumentSchema, 200);
  }

  async settingsDeltaStatus(): Promise<APIResponse> {
    return this.api.get("/api/settings/delta");
  }

  async aiModels(refresh = false): Promise<APIResponse> {
    return this.api.get("/api/ai/models", { refresh });
  }
}
