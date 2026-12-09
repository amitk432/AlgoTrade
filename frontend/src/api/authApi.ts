import { api } from "./axios";
import type { PremiumThreshold } from "./backtestApi";

export interface UserProfile {
  id: number;
  name: string;
  email: string | null;
  email_verified: boolean;
  google_linked: boolean;
  avatar_url: string | null;
  phone: string | null;
  timezone: string;
  preferred_currency: "INR" | "USD";
  default_lot_size: number;
  default_capital_usd: string;
  default_leverage?: number;
  default_margin_mode?: "portfolio" | "cross" | "isolated";
  default_expiry_mode?: "daily" | "weekly";
  default_entry_time_ist?: string;
  default_exit_time_ist?: string;
  default_fee_bps?: string;
  default_stop_loss_usd: string;
  default_take_profit_usd: string;
  default_stop_loss?: PremiumThreshold | null;
  default_take_profit?: PremiumThreshold | null;
  delta_configured: boolean;
  delta_key_hint: string | null;
  trading_mode?: "read_only" | "close_only" | "live";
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
  balance_protection_peak_pnl_usd?: number | null;
  balance_protection_locked_floor_usd?: number | null;
  balance_protection_last_triggered_at?: string | null;
  balance_protection_last_reason?: string | null;
  nvidia_nim_configured?: boolean;
  nvidia_nim_key_hint?: string | null;
  nvidia_nim_model?: string | null;
  smtp_enabled?: boolean;
  smtp_configured?: boolean;
  smtp_host?: string | null;
  smtp_port?: number | null;
  smtp_user?: string | null;
  smtp_password_set?: boolean;
  smtp_from?: string | null;
  smtp_to?: string | null;
  smtp_use_tls?: boolean;
  digest_email_enabled?: boolean;
  digest_interval_minutes?: number;
  digest_time_ist?: string;
  digest_last_sent_at?: string | null;
  operator_configured: boolean;
  operator_valid: boolean;
  role: string;
}

export interface SessionStatus {
  role: "operator" | "user";
  is_operator: boolean;
  execution: string;
  user: UserProfile | null;
}

export interface AuthProviders {
  enabled: boolean;
  direct_google: boolean;
  supabase_google: boolean;
  supabase_configured: boolean;
  client_id: string | null;
  redirect_uri: string;
  smtp_configured: boolean;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
  user: UserProfile;
}

export async function getSession(): Promise<SessionStatus> {
  return (await api.get<SessionStatus>("/auth/session")).data;
}

export async function getAuthProviders(): Promise<AuthProviders> {
  return (await api.get<AuthProviders>("/auth/providers")).data;
}

export async function signupWithEmail(payload: { name: string; email: string; password: string }) {
  return (
    await api.post<{
      status: string;
      email: string;
      message: string;
      delivery: string;
      dev_otp?: string;
    }>("/auth/signup", payload)
  ).data;
}

export async function verifyEmailOtp(payload: { email: string; otp: string }) {
  return (await api.post<AuthTokenResponse>("/auth/verify-email", payload)).data;
}

export async function resendEmailOtp(email: string) {
  return (
    await api.post<{ status: string; email?: string; delivery?: string; dev_otp?: string; message?: string }>(
      "/auth/resend-otp",
      { email },
    )
  ).data;
}

export async function loginWithEmail(payload: { email: string; password: string }) {
  return (await api.post<AuthTokenResponse>("/auth/login", payload)).data;
}

export async function forgotPassword(email: string) {
  return (
    await api.post<{ status: string; email?: string; delivery?: string; dev_otp?: string; message?: string }>(
      "/auth/forgot-password",
      { email },
    )
  ).data;
}

export async function resetPassword(payload: { email: string; otp: string; new_password: string }) {
  return (await api.post<AuthTokenResponse>("/auth/reset-password", payload)).data;
}

export async function logoutSession() {
  return (await api.post<{ status: string }>("/auth/logout")).data;
}

export async function getGoogleAuthorizeUrl(redirectUri?: string, mode: "login" | "link" = "login") {
  return (
    await api.get<{ url: string; code_verifier?: string }>("/auth/google/url", {
      params: { redirect_uri: redirectUri, mode },
    })
  ).data;
}

export async function completeGoogleCallback(payload: {
  code: string;
  state: string;
  redirect_uri?: string;
}) {
  return (await api.post<AuthTokenResponse>("/auth/google/callback", payload)).data;
}

export async function supabaseCallback(access_token: string) {
  return (await api.post<AuthTokenResponse>("/auth/supabase/callback", { access_token })).data;
}

export async function supabasePkceCallback(payload: { code: string; code_verifier: string }) {
  return (await api.post<AuthTokenResponse>("/auth/supabase/pkce", payload)).data;
}
