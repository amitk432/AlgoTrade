import { api } from "./axios";

export type AiModule =
  | "terminal"
  | "risk"
  | "mt5_algo"
  | "mt5_replay"
  | "gold_futures"
  | "delta_neutral"
  | "settings"
  | "health"
  | "manual_backtest"
  | "algo_trade"
  | "portfolio_overview"
  | "portfolio_active"
  | "portfolio_history";

export interface NimModelOption {
  id: string;
  label: string;
  owned_by: string;
  category: string;
  summary: string;
  context_window?: number | null;
  supports_thinking?: boolean;
  recommended?: boolean;
}

export interface NimTutorial {
  catalog_url: string;
  base_url: string;
  steps: string[];
  curl_example: string;
}

export interface NimCatalogResponse {
  source: "live" | "cache" | "fallback";
  default_model: string;
  configured: boolean;
  selected_model: string;
  models: NimModelOption[];
  tutorial: NimTutorial;
}

export interface AiAdviceResponse {
  module: AiModule;
  module_title: string;
  model: string;
  stance: string;
  verdict: string;
  confidence: string;
  summary: string;
  observations: string[];
  next_steps: string[];
  alternatives: string[];
  reasoning?: string | null;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
}

export async function getNimModels(refresh = false): Promise<NimCatalogResponse> {
  return (await api.get<NimCatalogResponse>("/ai/models", { params: refresh ? { refresh: true } : undefined })).data;
}

export async function requestAiAdvice(payload: {
  module: AiModule;
  context: Record<string, unknown>;
  question?: string;
  model?: string;
}): Promise<AiAdviceResponse> {
  return (await api.post<AiAdviceResponse>("/ai/advise", payload)).data;
}
