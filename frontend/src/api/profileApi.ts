import { api } from "./axios";
import type { PremiumThreshold } from "./backtestApi";
import type { UserProfile } from "./authApi";

export async function getProfile(): Promise<UserProfile> {
  return (await api.get<UserProfile>("/profile")).data;
}

export async function updateProfile(payload: {
  name?: string;
  phone?: string | null;
  avatar_url?: string | null;
  timezone?: string;
  preferred_currency?: "INR" | "USD";
  default_lot_size?: number;
  default_capital_usd?: string;
  default_leverage?: number;
  default_margin_mode?: "portfolio" | "cross" | "isolated";
  default_expiry_mode?: "daily" | "weekly";
  default_entry_time_ist?: string;
  default_exit_time_ist?: string;
  default_fee_bps?: string;
  default_stop_loss?: PremiumThreshold;
  default_take_profit?: PremiumThreshold;
  balance_protection_enabled?: boolean;
  balance_protection_max_loss_usd?: string;
  balance_protection_max_loss_unit?: "usd" | "percent";
  balance_protection_breakeven_enabled?: boolean;
  balance_protection_breakeven_activation_usd?: string;
  balance_protection_breakeven_unit?: "usd" | "percent";
  balance_protection_breakeven_profit_usd?: string;
  balance_protection_trailing_enabled?: boolean;
  balance_protection_trail_activation_usd?: string;
  balance_protection_trail_activate_unit?: "usd" | "percent";
  balance_protection_trail_offset_usd?: string;
  balance_protection_trail_offset_unit?: "usd" | "percent";
}): Promise<UserProfile> {
  return (await api.put<UserProfile>("/profile", payload)).data;
}

export async function changePassword(payload: { current_password?: string; new_password: string }) {
  return (await api.put<{ status: string }>("/profile/password", payload)).data;
}

export async function saveProfileDeltaKey(payload: { api_key: string; api_secret: string }): Promise<UserProfile> {
  return (await api.put<UserProfile>("/profile/delta-key", payload)).data;
}

export async function removeProfileDeltaKey(): Promise<UserProfile> {
  return (await api.delete<UserProfile>("/profile/delta-key")).data;
}

export async function saveProfileOperatorToken(token: string): Promise<UserProfile> {
  return (await api.put<UserProfile>("/profile/operator-token", { token })).data;
}

export async function removeProfileOperatorToken(): Promise<UserProfile> {
  return (await api.delete<UserProfile>("/profile/operator-token")).data;
}

export async function saveProfileNvidiaNim(payload: {
  api_key?: string;
  model?: string;
}): Promise<UserProfile> {
  return (await api.put<UserProfile>("/profile/nvidia-nim", payload)).data;
}

export async function removeProfileNvidiaNim(): Promise<UserProfile> {
  return (await api.delete<UserProfile>("/profile/nvidia-nim")).data;
}

export async function linkGoogleAccount(payload: {
  code: string;
  state: string;
  redirect_uri?: string;
}): Promise<UserProfile> {
  return (await api.post<UserProfile>("/profile/google/link", payload)).data;
}

export async function linkSupabaseGoogle(access_token: string): Promise<UserProfile> {
  return (await api.post<UserProfile>("/profile/supabase/link", { access_token })).data;
}

export async function linkSupabasePkceGoogle(payload: {
  code: string;
  code_verifier: string;
}): Promise<UserProfile> {
  return (await api.post<UserProfile>("/profile/supabase/pkce-link", payload)).data;
}

export async function unlinkGoogleAccount(): Promise<UserProfile> {
  return (await api.delete<UserProfile>("/profile/google/link")).data;
}

export interface SmtpConfigPayload {
  smtp_enabled: boolean;
  smtp_host?: string | null;
  smtp_port?: number;
  smtp_user?: string | null;
  smtp_password?: string | null;
  smtp_from?: string | null;
  smtp_to?: string | null;
  smtp_use_tls?: boolean;
  digest_email_enabled?: boolean;
  digest_interval_minutes?: number;
  digest_time_ist?: string;
}

export async function saveSmtpConfig(payload: SmtpConfigPayload): Promise<UserProfile> {
  return (await api.put<UserProfile>("/profile/smtp", payload)).data;
}

export async function testSmtpConfig(): Promise<{ status: string; recipient?: string; message?: string }> {
  return (await api.post<{ status: string; recipient?: string; message?: string }>("/profile/smtp/test")).data;
}

export async function sendDigestNow(): Promise<{ status: string; recipient?: string; message?: string }> {
  return (await api.post<{ status: string; recipient?: string; message?: string }>("/profile/smtp/digest-now")).data;
}

export async function deleteSmtpConfig(): Promise<UserProfile> {
  return (await api.delete<UserProfile>("/profile/smtp")).data;
}

export type TradingMode = "read_only" | "close_only" | "live";

export async function setTradingMode(mode: TradingMode, confirmation?: string): Promise<{ trading_mode: TradingMode }> {
  return (await api.put("/profile/trading-mode", { mode, confirmation })).data;
}

export type MarginMode = "portfolio" | "cross" | "isolated";

/** Switches the whole Delta account's margin mode now; Delta's confirmed mode comes back. */
export async function setAccountMarginMode(margin_mode: MarginMode): Promise<{ margin_mode: MarginMode }> {
  return (await api.put("/profile/margin-mode", { margin_mode })).data;
}

/** Read-only: the margin mode Delta reports for the account (null when it doesn't say). */
export async function getAccountMarginMode(): Promise<{ margin_mode: MarginMode | null }> {
  return (await api.get("/profile/margin-mode")).data;
}
