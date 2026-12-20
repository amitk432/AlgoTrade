import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";
import { AlgoListResponseSchema, AlgoStrategySchema } from "../schemas/apiSchemas";

export class AlgoClient {
  constructor(private readonly api: ApiClient) {}

  async list(): Promise<ReturnType<typeof AlgoListResponseSchema.parse>> {
    const res = await this.api.get("/api/algos");
    return this.api.parse(res, AlgoListResponseSchema, 200);
  }

  async rawList(): Promise<APIResponse> {
    return this.api.get("/api/algos");
  }

  async optionsPreview(symbol = "BTC"): Promise<APIResponse> {
    return this.api.get("/api/algos/options-preview", { symbol });
  }

  async createRaw(payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.post("/api/algos", payload);
  }

  async create(payload: Record<string, unknown>): Promise<ReturnType<typeof AlgoStrategySchema.parse>> {
    const res = await this.createRaw(payload);
    return this.api.parse(res, AlgoStrategySchema, 201);
  }

  async rename(algoId: number, payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.patch(`/api/algos/${algoId}/name`, payload);
  }

  async update(algoId: number, payload: Record<string, unknown>): Promise<APIResponse> {
    return this.api.put(`/api/algos/${algoId}`, payload);
  }

  async toggle(algoId: number): Promise<APIResponse> {
    return this.api.post(`/api/algos/${algoId}/toggle`);
  }

  async setMode(algoId: number, executionMode: "paper" | "live"): Promise<APIResponse> {
    return this.api.patch(`/api/algos/${algoId}/mode`, { execution_mode: executionMode });
  }

  async evaluate(algoId: number): Promise<APIResponse> {
    return this.api.post(`/api/algos/${algoId}/evaluate`);
  }

  async emergencyStop(): Promise<APIResponse> {
    return this.api.post("/api/algos/emergency-stop");
  }

  async delete(algoId: number): Promise<APIResponse> {
    return this.api.delete(`/api/algos/${algoId}`);
  }
}
