import { z } from "zod";

export const TradingModeSchema = z.enum(["disconnected", "read_only", "close_only", "live"]);

export const HealthResponseSchema = z
  .object({
    status: z.literal("ok"),
  })
  .strict();

export const ProvidersResponseSchema = z.object({
  enabled: z.boolean(),
});

export const WorkspaceUserSchema = z.object({
  id: z.number().optional(),
  name: z.string().optional(),
  email: z.string().optional().nullable(),
  trading_mode: TradingModeSchema,
  delta_configured: z.boolean(),
  nim_configured: z.boolean().optional(),
  preferred_currency: z.string().optional(),
  timezone: z.string().optional(),
});

export const SessionResponseSchema = z.object({
  role: z.enum(["operator", "user"]),
  is_operator: z.boolean(),
  user: WorkspaceUserSchema,
  execution: TradingModeSchema,
});

export const AuthTokenResponseSchema = z.object({
  access_token: z.string().min(10),
  token_type: z.literal("bearer"),
  user: WorkspaceUserSchema,
});

export const SignupResponseSchema = z.object({
  status: z.literal("verification_required"),
  email: z.string().email(),
  message: z.string(),
});

export const AlgoStrategySchema = z.object({
  id: z.number(),
  name: z.string(),
  strategy_type: z.enum(["btc_atm_straddle", "xaut_atm_straddle"]),
  execution_mode: z.enum(["paper", "live"]),
  symbol: z.enum(["BTC", "XAUT"]),
  lots_per_leg: z.number(),
  total_lots: z.number().nullish(),
  normalize_lots_enabled: z.boolean().nullish(),
  combined_stop_loss_usd: z.number(),
  combined_sl_unit: z.enum(["percent", "points", "usd"]),
  combined_take_profit_usd: z.number(),
  combined_tp_unit: z.enum(["percent", "points", "usd"]),
  disable_tp_on_trailing: z.boolean().optional(),
  is_active: z.boolean(),
});

export const AlgoListResponseSchema = z.object({
  algos: z.array(AlgoStrategySchema),
  cycles: z.array(z.record(z.unknown())),
  logs: z.array(z.record(z.unknown())),
});

export const GoldDatesResponseSchema = z.object({
  symbol: z.string(),
  timeframes: z.array(z.number()),
  templates: z.array(
    z.object({
      name: z.string(),
      title: z.string(),
      description: z.string(),
    }),
  ),
});

export const OpenApiDocumentSchema = z.object({
  openapi: z.string(),
  paths: z.record(z.record(z.unknown())),
});
