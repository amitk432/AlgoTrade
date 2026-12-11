import { ProcessScene, SETTINGS_STAGES } from "../components/visuals/ProcessScene";
import { ThemeSwitch } from "../components/ui/ThemeSwitch";
import { Link, useSearchParams } from "react-router-dom";
import { type FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAuthProviders, getGoogleAuthorizeUrl } from "../api/authApi";
import {
  changePassword,
  getProfile,
  removeProfileDeltaKey,
  removeProfileOperatorToken,
  saveProfileDeltaKey,
  saveProfileOperatorToken,
  unlinkGoogleAccount,
  updateProfile,
} from "../api/profileApi";
import { NvidiaNimConfig } from "../components/forms/NvidiaNimConfig";
import { SmtpConfigForm } from "../components/forms/SmtpConfigForm";
import { PremiumField } from "../components/forms/PremiumField";
import { profileThresholds } from "../components/forms/premiumThresholds";
import { CustomSelect } from "../components/ui/CustomSelect";
import { useConfirmDialog } from "../components/ui/ConfirmDialog";
import { Icon } from "../components/ui/Icon";
import {
  buildBalanceProtectionConfirm,
  buildRemoveDeltaKeyConfirm,
  buildRemoveOperatorTokenConfirm,
  buildSaveOperatorTokenConfirm,
  buildReplaceDeltaKeyConfirm,
  buildUnlinkGoogleConfirm,
  buildUpdatePasswordConfirm,
} from "../components/modals/profileConfirmPresets";
import { DataError, DataState, Notice, SectionHeading, requestError } from "../components/ui/Workspace";

const TIMEZONES = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST, UTC+5:30)" },
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "America/New_York (EST/EDT)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT, UTC+8)" },
];

const CURRENCY_OPTS = [
  { value: "USD", label: "USD ($)" },
  { value: "INR", label: "INR (₹)" },
];

const MARGIN_MODE_OPTS = [
  { value: "portfolio", label: "Portfolio Margin" },
  { value: "cross", label: "Cross Margin" },
  { value: "isolated", label: "Isolated Margin" },
];

const EXPIRY_MODE_OPTS = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
];

const settingsSections = [
  ["account", "Trading defaults", "user"],
  ["appearance", "Appearance", "screen"],
  ["delta", "Delta Exchange API", "key"],
  ["protection", "Balance Protection", "shield"],
  ["ai", "AI configuration", "sparkles"],
  ["smtp", "Email delivery", "bell"],
  ["security", "Security & Operator", "lock"],
] as const;

export default function ProfilePage({ onProfileUpdated }: { onProfileUpdated?: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirmDialog();
  const profile = useQuery({ queryKey: ["user-profile"], queryFn: getProfile });
  const providers = useQuery({ queryKey: ["auth-providers"], queryFn: getAuthProviders });
  const [params] = useSearchParams();
  const activeTab = settingsSections.find(([key]) => key === params.get("section"))?.[0] ?? "account";

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [currency, setCurrency] = useState<"INR" | "USD">("USD");
  const [lotSize, setLotSize] = useState("100");
  const [capitalUsd, setCapitalUsd] = useState("100");
  const [leverage, setLeverage] = useState("50");
  const [marginMode, setMarginMode] = useState<"portfolio" | "cross" | "isolated">("portfolio");
  const [expiryMode, setExpiryMode] = useState<"daily" | "weekly">("daily");
  const [entryTimeIst, setEntryTimeIst] = useState("23:00");
  const [exitTimeIst, setExitTimeIst] = useState("09:00");
  const [feeBps, setFeeBps] = useState("1");
  const [stopLoss, setStopLoss] = useState(() => profileThresholds().stop_loss);
  const [takeProfit, setTakeProfit] = useState(() => profileThresholds().take_profit);
  const [protectionEnabled, setProtectionEnabled] = useState(false);
  const [protectionMaxLossUsd, setProtectionMaxLossUsd] = useState("50");
  const [protectionMaxLossUnit, setProtectionMaxLossUnit] = useState<"usd" | "percent">("usd");
  const [breakevenEnabled, setBreakevenEnabled] = useState(false);
  const [breakevenActivationUsd, setBreakevenActivationUsd] = useState("20");
  const [breakevenUnit, setBreakevenUnit] = useState<"usd" | "percent">("percent");
  const [breakevenProfitUsd, setBreakevenProfitUsd] = useState("1");
  const [trailingEnabled, setTrailingEnabled] = useState(false);
  const [trailActivationUsd, setTrailActivationUsd] = useState("20");
  const [trailActivateUnit, setTrailActivateUnit] = useState<"usd" | "percent">("percent");
  const [trailOffsetUsd, setTrailOffsetUsd] = useState("50");
  const [trailOffsetUnit, setTrailOffsetUnit] = useState<"usd" | "percent">("percent");

  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [opToken, setOpToken] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");

  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!profile.data) return;
    setName(profile.data.name || "");
    setPhone(profile.data.phone || "");
    setAvatarUrl(profile.data.avatar_url || "");
    setTimezone(profile.data.timezone || "Asia/Kolkata");
    setCurrency(profile.data.preferred_currency || "USD");
    setLotSize(String(profile.data.default_lot_size ?? 100));
    setCapitalUsd(profile.data.default_capital_usd || "100");
    setLeverage(String(profile.data.default_leverage ?? 50));
    setMarginMode(profile.data.default_margin_mode || "portfolio");
    setExpiryMode(profile.data.default_expiry_mode || "daily");
    setEntryTimeIst(profile.data.default_entry_time_ist || "23:00");
    setExitTimeIst(profile.data.default_exit_time_ist || "09:00");
    setFeeBps(profile.data.default_fee_bps || "1.5");
    const defaults = profileThresholds(profile.data);
    setStopLoss(defaults.stop_loss);
    setTakeProfit(defaults.take_profit);
    setProtectionEnabled(Boolean(profile.data.balance_protection_enabled));
    setProtectionMaxLossUsd(profile.data.balance_protection_max_loss_usd || "50");
    setProtectionMaxLossUnit(profile.data.balance_protection_max_loss_unit || "usd");
    setBreakevenEnabled(Boolean(profile.data.balance_protection_breakeven_enabled));
    setBreakevenActivationUsd(profile.data.balance_protection_breakeven_activation_usd || "20");
    setBreakevenUnit(profile.data.balance_protection_breakeven_unit || "percent");
    setBreakevenProfitUsd(profile.data.balance_protection_breakeven_profit_usd || "1");
    setTrailingEnabled(Boolean(profile.data.balance_protection_trailing_enabled));
    setTrailActivationUsd(profile.data.balance_protection_trail_activation_usd || "20");
    setTrailActivateUnit(profile.data.balance_protection_trail_activate_unit || "percent");
    setTrailOffsetUsd(profile.data.balance_protection_trail_offset_usd || "50");
    setTrailOffsetUnit(profile.data.balance_protection_trail_offset_unit || "percent");
  }, [profile.data]);

  function refreshAll() {
    void qc.invalidateQueries({ queryKey: ["user-profile"] });
    void qc.invalidateQueries({ queryKey: ["session-status"] });
    onProfileUpdated?.();
  }

  const saveDetails = useMutation({
    mutationFn: () =>
      updateProfile({
        name,
        phone: phone.trim() || null,
        avatar_url: avatarUrl.trim() || null,
        timezone,
        preferred_currency: currency,
        default_lot_size: Number(lotSize) || 100,
        default_capital_usd: capitalUsd,
        default_leverage: Math.min(200, Math.max(1, Number(leverage) || 50)),
        default_margin_mode: marginMode,
        default_expiry_mode: expiryMode,
        default_entry_time_ist: entryTimeIst || "23:00",
        default_exit_time_ist: exitTimeIst || "09:00",
        default_fee_bps: feeBps || "1.5",
        default_stop_loss: stopLoss,
        default_take_profit: takeProfit,
      }),
    onSuccess: () => {
      setMsg({ kind: "success", text: "Profile & default strategy settings saved." });
      refreshAll();
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Could not update profile.") }),
  });

  const saveProtection = useMutation({
    mutationFn: () =>
      updateProfile({
        balance_protection_enabled: protectionEnabled,
        balance_protection_max_loss_usd: protectionMaxLossUsd || "50",
        balance_protection_max_loss_unit: protectionMaxLossUnit,
        balance_protection_breakeven_enabled: breakevenEnabled,
        balance_protection_breakeven_activation_usd: breakevenActivationUsd || "10",
        balance_protection_breakeven_unit: breakevenUnit,
        balance_protection_breakeven_profit_usd: breakevenProfitUsd || "1",
        balance_protection_trailing_enabled: trailingEnabled,
        balance_protection_trail_activation_usd: trailActivationUsd || "20",
        balance_protection_trail_activate_unit: trailActivateUnit,
        balance_protection_trail_offset_usd: trailOffsetUsd || "10",
        balance_protection_trail_offset_unit: trailOffsetUnit,
      }),
    onSuccess: (updated) => {
      const parts: string[] = [];
      if (updated.balance_protection_enabled) {
        parts.push(
          updated.balance_protection_max_loss_unit === "percent"
            ? `Max Loss -${updated.balance_protection_max_loss_usd}% of Day Capital`
            : `Max Loss -$${updated.balance_protection_max_loss_usd}`,
        );
      }
      if (updated.balance_protection_breakeven_enabled) {
        const beTxt = updated.balance_protection_breakeven_unit === "percent"
          ? `${updated.balance_protection_breakeven_activation_usd}% of TP`
          : `+$${updated.balance_protection_breakeven_activation_usd}`;
        parts.push(`Breakeven at ${beTxt} (Fees + $${updated.balance_protection_breakeven_profit_usd})`);
      }
      if (updated.balance_protection_trailing_enabled) {
        const trActTxt = updated.balance_protection_trail_activate_unit === "percent"
          ? `${updated.balance_protection_trail_activation_usd}% of TP`
          : `+$${updated.balance_protection_trail_activation_usd}`;
        const trOffTxt = updated.balance_protection_trail_offset_unit === "percent"
          ? `${updated.balance_protection_trail_offset_usd}% of Peak`
          : `$${updated.balance_protection_trail_offset_usd}`;
        parts.push(`Trailing SL at ${trActTxt} (-${trOffTxt} trail)`);
      }
      setMsg({
        kind: "success",
        text: parts.length ? `Portfolio protection saved: ${parts.join(" · ")}.` : "Portfolio protection rules disabled.",
      });
      refreshAll();
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Could not save balance protection settings.") }),
  });

  const saveDelta = useMutation({
    mutationFn: () => saveProfileDeltaKey({ api_key: apiKey, api_secret: apiSecret }),
    onSuccess: () => {
      setApiKey("");
      setApiSecret("");
      setMsg({ kind: "success", text: "Delta Exchange India key verified and saved securely." });
      void qc.invalidateQueries({ queryKey: ["portfolio-overview"] });
      void qc.invalidateQueries({ queryKey: ["portfolio-active"] });
      refreshAll();
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Delta rejected the API key.") }),
  });

  const removeDelta = useMutation({
    mutationFn: removeProfileDeltaKey,
    onSuccess: () => {
      setMsg({ kind: "success", text: "Delta Exchange India key removed from your profile." });
      refreshAll();
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Could not remove Delta key.") }),
  });

  const saveOp = useMutation({
    mutationFn: () => saveProfileOperatorToken(opToken),
    onSuccess: () => {
      setOpToken("");
      setMsg({ kind: "success", text: "Workspace operator token verified and attached to your profile." });
      refreshAll();
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Invalid workspace operator token.") }),
  });

  const removeOp = useMutation({
    mutationFn: removeProfileOperatorToken,
    onSuccess: () => {
      setMsg({ kind: "success", text: "Operator token detached from your profile." });
      refreshAll();
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Could not detach operator token.") }),
  });

  const savePw = useMutation({
    mutationFn: () => changePassword({ current_password: curPw || undefined, new_password: newPw }),
    onSuccess: () => {
      setCurPw("");
      setNewPw("");
      setMsg({ kind: "success", text: "Password updated successfully." });
    },
    onError: (err) => setMsg({ kind: "error", text: requestError(err, "Could not update password.") }),
  });

  async function handleLinkGoogle() {
    try {
      sessionStorage.setItem("google_oauth_mode", "link");
      const { url, code_verifier } = await getGoogleAuthorizeUrl(`${window.location.origin}/auth/google/callback`, "link");
      if (code_verifier) {
        sessionStorage.setItem("supa_pkce_verifier", code_verifier);
      } else {
        sessionStorage.removeItem("supa_pkce_verifier");
      }
      window.location.assign(url);
    } catch (err) {
      sessionStorage.removeItem("google_oauth_mode");
      sessionStorage.removeItem("supa_pkce_verifier");
      setMsg({ kind: "error", text: requestError(err, "Google OAuth is not configured in .env yet.") });
    }
  }

  async function handleUnlinkGoogle() {
    try {
      await unlinkGoogleAccount();
      setMsg({ kind: "success", text: "Google account unlinked." });
      refreshAll();
    } catch (err) {
      setMsg({ kind: "error", text: requestError(err, "Could not unlink Google account.") });
    }
  }

  if (profile.isPending) {
    return <DataState kind="loading" title="Loading profile & API vault…" />;
  }
  if (profile.isError) return <DataError error={profile.error} title="Could not load workspace settings" retry={() => void profile.refetch()} />;
  const p = profile.data;
  const isVirtualOperator = p?.id === 0;

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Workspace settings</h1>
          <p className="hint">
            Manage personal trading defaults, encrypted Delta Exchange India API credentials, Google linking, and optional operator access.
          </p>
        </div>
        <div className="summary-meta">
          <span className={p?.delta_configured ? "pill pill-gain" : "pill"}>
            {p?.delta_configured ? `Delta key saved · ${p.delta_key_hint}` : "Delta Key Missing"}
          </span>
          <span className={p?.operator_valid ? "pill pill-gain" : "pill"}>
            {p?.operator_valid ? "Operator Active" : "Standard User"}
          </span>
        </div>
      </div>

      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <ProcessScene title="Workspace controls" stages={SETTINGS_STAGES} />

      <div className="settings-layout">
      <nav className="settings-nav" aria-label="Profile settings sections">
        {settingsSections.map(([key, label, icon]) => (
          <Link key={key} to={key === "account" ? "/profile" : `/profile?section=${key}`}
            aria-current={activeTab === key ? "page" : undefined}
            className={activeTab === key ? "tab-pill is-active" : "tab-pill"}>
            <Icon name={icon} width="14" height="14" /> {label}
          </Link>
        ))}
      </nav>

      <div className="stack">
        {activeTab === "appearance" && <section className="panel">
          <h2>Appearance</h2>
          <div className="appearance-settings"><div><h3>Color theme</h3><ThemeSwitch /></div>
      <label className="density-setting">Table density
        <CustomSelect
          ariaLabel="Table density"
          value={document.documentElement.dataset.density || "compact"}
          options={[
            { value: "compact", label: "Compact" },
            { value: "comfortable", label: "Comfortable" },
          ]}
          onChange={(val) => {
            document.documentElement.dataset.density = val;
            try { localStorage.setItem("delta-density", val); } catch { /* Applies for this session. */ }
          }}
        />
      </label>
          </div></section>}
        {activeTab === "account" && (
        <section className="panel">
          <SectionHeading
            title="Account & Trading Defaults"
            description={isVirtualOperator ? "Sign up with email or Google to customize personal profile details." : "Pre-fills backtesting currency, position size, and contact info."}
          />

          <form
            className="form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              saveDetails.mutate();
            }}
          >
            <div className="fields fields-2">
              <label>
                Full Name
                <input type="text" value={name} disabled={isVirtualOperator} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label>
                Email Address
                <input type="email" value={p?.email ?? "Headless Operator"} disabled />
              </label>
              <label>
                Contact Phone (Profile)
                <input type="text" value={phone} disabled={isVirtualOperator} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98..." />
              </label>
              <label>
                Avatar URL
                <input type="url" value={avatarUrl} disabled={isVirtualOperator} onChange={(e) => setAvatarUrl(e.target.value)} placeholder="https://..." />
              </label>
            </div>

            <div className="fields fields-2">
              <label>
                Timezone
                <CustomSelect ariaLabel="Timezone" value={timezone} options={TIMEZONES} onChange={setTimezone} />
              </label>
              <label>
                Preferred Display Currency
                <CustomSelect ariaLabel="Preferred Currency" value={currency} options={CURRENCY_OPTS} onChange={(v) => setCurrency(v as "INR" | "USD")} />
              </label>
              <label>
                Default Lot Size
                <input type="number" min="1" value={lotSize} disabled={isVirtualOperator} onChange={(e) => setLotSize(e.target.value)} />
              </label>
              <label>
                Default Capital (USD)
                <input type="number" min="1" step="0.01" value={capitalUsd} disabled={isVirtualOperator} onChange={(e) => setCapitalUsd(e.target.value)} />
              </label>
              <label>
                Default Leverage (x)
                <input type="number" min="1" max="200" step="1" value={leverage} disabled={isVirtualOperator} onChange={(e) => setLeverage(e.target.value)} />
              </label>
              <label>
                Default Margin Mode
                <CustomSelect ariaLabel="Default Margin Mode" value={marginMode} options={MARGIN_MODE_OPTS} onChange={(v) => setMarginMode(v as "portfolio" | "cross" | "isolated")} />
              </label>
              <label>
                Default Expiry Mode
                <CustomSelect ariaLabel="Default Expiry Mode" value={expiryMode} options={EXPIRY_MODE_OPTS} onChange={(v) => setExpiryMode(v as "daily" | "weekly")} />
              </label>
              <label>
                Default Fee (bps)
                <input type="number" min="0" max="100" step="0.1" value={feeBps} disabled={isVirtualOperator} onChange={(e) => setFeeBps(e.target.value)} />
              </label>
              <label>
                Default Entry Time (IST)
                <input type="time" value={entryTimeIst} disabled={isVirtualOperator} onChange={(e) => setEntryTimeIst(e.target.value)} />
              </label>
              <label>
                Default Exit Time (IST)
                <input type="time" value={exitTimeIst} disabled={isVirtualOperator} onChange={(e) => setExitTimeIst(e.target.value)} />
              </label>
            </div>
            <div className="premium-fields">
              <PremiumField label="Default Stop Loss" threshold={stopLoss} onChange={setStopLoss} disabled={isVirtualOperator} />
              <PremiumField label="Default Take Profit" threshold={takeProfit} onChange={setTakeProfit} disabled={isVirtualOperator} takeProfit />
            </div>

            {!isVirtualOperator && (
              <div className="actions end">
                <button type="submit" disabled={saveDetails.isPending}>
                  {saveDetails.isPending ? "Saving…" : "Save Profile & Defaults"}
                </button>
              </div>
            )}
          </form>
        </section>
        )}

        {activeTab === "delta" && (
        <section className="panel">
          <SectionHeading
            title="Delta Exchange India API Key"
            description="Encrypted per user in PostgreSQL. Powers Portfolio Overview, Active Trades, History & Live Orders (api.india.delta.exchange)."
          />
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (p?.delta_configured) {
                confirm.ask(buildReplaceDeltaKeyConfirm(p.delta_key_hint, () => saveDelta.mutate()));
                return;
              }
              saveDelta.mutate();
            }}
          >
            <label>
              API Key
              <input
                type="password"
                required
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={p?.delta_key_hint ? `Current: ${p.delta_key_hint} (paste new key to replace)` : "Paste Delta India API key"}
              />
            </label>
            <label>
              API Secret
              <input
                type="password"
                required
                autoComplete="off"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                placeholder="Paste Delta India API secret"
              />
            </label>
            <div className="actions">
              <button type="submit" disabled={saveDelta.isPending}>
                <Icon name="key" width="15" height="15" /> {saveDelta.isPending ? "Verifying with Delta…" : p?.delta_configured ? "Verify & Replace Key" : "Verify & Save Key"}
              </button>
              {p?.delta_configured && (
                <button
                  type="button"
                  className="danger"
                  disabled={removeDelta.isPending}
                  onClick={() => confirm.ask(buildRemoveDeltaKeyConfirm(p.delta_key_hint, () => removeDelta.mutate()))}
                >
                  Remove Key
                </button>
              )}
            </div>
          </form>
        </section>
        )}

        {activeTab === "protection" && (
        <section className="panel">
          <SectionHeading
            title="Portfolio Balance Protection"
            description="Automatically closes all active Delta trades when combined unrealized loss hits your limit (checked every 250 ms by the protection service, using the realizable exit price from the live order book plus fees; works with the browser closed)."
          />
          {!p?.delta_configured && !isVirtualOperator && (
            <Notice kind="info">
              Add and verify your Delta Exchange India API key above to enable Portfolio Balance Protection.
            </Notice>
          )}
          {isVirtualOperator && (
            <Notice kind="info">
              Sign in with an email or Google account to configure per-user Portfolio Balance Protection.
            </Notice>
          )}
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const maxLossVal = Number(protectionMaxLossUsd);
              if (!Number.isFinite(maxLossVal) || maxLossVal <= 0) {
                setMsg({ kind: "error", text: "Max combined loss limit must be greater than 0." });
                return;
              }
              if (protectionMaxLossUnit === "percent" && maxLossVal > 100) {
                setMsg({ kind: "error", text: "Day capital loss limit cannot exceed 100%." });
                return;
              }
              if (breakevenEnabled) {
                const beAct = Number(breakevenActivationUsd);
                const beBuf = Number(breakevenProfitUsd);
                if (!Number.isFinite(beAct) || beAct < 0 || !Number.isFinite(beBuf) || beBuf < 0) {
                  setMsg({ kind: "error", text: "Breakeven activation and profit buffer must be 0 or greater." });
                  return;
                }
                if (breakevenUnit === "percent" && beAct > 100) {
                  setMsg({ kind: "error", text: "Breakeven activation percentage cannot exceed 100% of TP." });
                  return;
                }
              }
              if (trailingEnabled) {
                const trAct = Number(trailActivationUsd);
                const trOff = Number(trailOffsetUsd);
                if (!Number.isFinite(trAct) || trAct < 0 || (trailActivateUnit === "percent" && trAct > 100)) {
                  setMsg({ kind: "error", text: "Trailing activation percentage must be between 0% and 100%." });
                  return;
                }
                if (!Number.isFinite(trOff) || trOff <= 0 || (trailOffsetUnit === "percent" && trOff > 100)) {
                  setMsg({ kind: "error", text: "Trailing offset must be greater than 0 (and at most 100% of peak)." });
                  return;
                }
              }
              setMsg(null);
              confirm.ask(
                buildBalanceProtectionConfirm(
                  {
                    wasEnabled: Boolean(p?.balance_protection_enabled),
                    protectionEnabled,
                    maxLossValue: protectionMaxLossUsd,
                    maxLossUnit: protectionMaxLossUnit,
                    breakevenEnabled,
                    breakevenActivation: breakevenActivationUsd,
                    breakevenUnit,
                    breakevenProfit: breakevenProfitUsd,
                    trailingEnabled,
                    trailActivation: trailActivationUsd,
                    trailActivateUnit,
                    trailOffset: trailOffsetUsd,
                    trailOffsetUnit,
                  },
                  () => saveProtection.mutate(),
                ),
              );
            }}
          >
            <div className="form-grid-2">
              <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "10px", cursor: p?.delta_configured && !isVirtualOperator ? "pointer" : "not-allowed" }}>
                <input
                  type="checkbox"
                  checked={protectionEnabled}
                  disabled={!p?.delta_configured || isVirtualOperator}
                  onChange={(e) => setProtectionEnabled(e.target.checked)}
                  style={{ width: "18px", height: "18px", margin: 0 }}
                />
                <span>
                  <strong>Enable Balance Protection</strong>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {protectionEnabled && p?.delta_configured
                      ? protectionMaxLossUnit === "percent"
                        ? `Active — auto-closes when day loss hits -${protectionMaxLossUsd || "10"}% of day capital`
                        : `Active — auto-closes all positions at -$${protectionMaxLossUsd || "50"}`
                      : "Disabled"}
                  </div>
                </span>
              </label>

              <label>
                Max Combined Loss Limit ({protectionMaxLossUnit === "percent" ? "% Day Capital" : "USD"})
                <div className="input-unit-row">
                  <input
                    type="number"
                    min="0.5"
                    max={protectionMaxLossUnit === "percent" ? 100 : undefined}
                    step="0.5"
                    required
                    value={protectionMaxLossUsd}
                    disabled={isVirtualOperator}
                    onChange={(e) => setProtectionMaxLossUsd(e.target.value)}
                    placeholder={protectionMaxLossUnit === "percent" ? "10" : "50"}
                  />
                  <CustomSelect
                    compact
                    align="right"
                    ariaLabel="Balance protection max loss unit"
                    disabled={isVirtualOperator}
                    value={protectionMaxLossUnit}
                    onChange={(v) => setProtectionMaxLossUnit(v as "usd" | "percent")}
                    options={[
                      { value: "usd", label: "USD ($)" },
                      { value: "percent", label: "% Day Cap" },
                    ]}
                  />
                </div>
                <small className="hint" style={{ margin: 0 }}>
                  {protectionMaxLossUnit === "percent"
                    ? "Tracks today's realized P&L + open exit P&L against today's opening capital."
                    : "Triggers when open net exit P&L drops below this USD threshold."}
                </small>
              </label>
            </div>

            <div className="fields">
              <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "10px", cursor: p?.delta_configured && !isVirtualOperator ? "pointer" : "not-allowed" }}>
                <input
                  type="checkbox"
                  checked={breakevenEnabled}
                  disabled={!p?.delta_configured || isVirtualOperator}
                  onChange={(e) => setBreakevenEnabled(e.target.checked)}
                  style={{ width: "18px", height: "18px", margin: 0 }}
                />
                <span>
                  <strong>Enable Portfolio Breakeven</strong>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    Monitors complete portfolio balance. Once combined profit hits activation, locks SL at your configured Profit Buffer (e.g. +$1).
                  </div>
                </span>
              </label>
            </div>

            {breakevenEnabled && (
              <div className="fields fields-2">
                <label>
                  Breakeven Activation ({breakevenUnit === "percent" ? "% of TP" : "USD"})
                  <div className="input-unit-row">
                    <input
                      type="number"
                      min="0"
                      max={breakevenUnit === "percent" ? 100 : undefined}
                      step="0.5"
                      required
                      value={breakevenActivationUsd}
                      disabled={isVirtualOperator}
                      onChange={(e) => setBreakevenActivationUsd(e.target.value)}
                      placeholder="10"
                    />
                    <CustomSelect
                      compact
                      align="right"
                      ariaLabel="Profile breakeven unit"
                      disabled={isVirtualOperator}
                      value={breakevenUnit}
                      onChange={(v) => setBreakevenUnit(v as "usd" | "percent")}
                      options={[
                        { value: "usd", label: "USD ($)" },
                        { value: "percent", label: "% of TP" },
                      ]}
                    />
                  </div>
                </label>
                <label>
                  Locked Profit Buffer (USD)
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    required
                    value={breakevenProfitUsd}
                    disabled={isVirtualOperator}
                    onChange={(e) => setBreakevenProfitUsd(e.target.value)}
                    placeholder="1"
                  />
                </label>
              </div>
            )}

            <div className="fields">
              <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "10px", cursor: p?.delta_configured && !isVirtualOperator ? "pointer" : "not-allowed" }}>
                <input
                  type="checkbox"
                  checked={trailingEnabled}
                  disabled={!p?.delta_configured || isVirtualOperator}
                  onChange={(e) => setTrailingEnabled(e.target.checked)}
                  style={{ width: "18px", height: "18px", margin: 0 }}
                />
                <span>
                  <strong>Enable Portfolio Trailing Stop Loss</strong>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    Activates once combined portfolio P&amp;L reaches your activation target, then trails peak P&amp;L by the configured offset.
                  </div>
                </span>
              </label>
            </div>

            {trailingEnabled && (
              <div className="fields fields-2">
                <label>
                  Trailing Activation Profit ({trailActivateUnit === "percent" ? "% of TP" : "USD"})
                  <div className="input-unit-row">
                    <input
                      type="number"
                      min="0"
                      max={trailActivateUnit === "percent" ? 100 : undefined}
                      step="0.5"
                      required
                      value={trailActivationUsd}
                      disabled={isVirtualOperator}
                      onChange={(e) => setTrailActivationUsd(e.target.value)}
                      placeholder="20"
                    />
                    <CustomSelect
                      compact
                      align="right"
                      ariaLabel="Profile trailing activation unit"
                      disabled={isVirtualOperator}
                      value={trailActivateUnit}
                      onChange={(v) => setTrailActivateUnit(v as "usd" | "percent")}
                      options={[
                        { value: "usd", label: "USD ($)" },
                        { value: "percent", label: "% of TP" },
                      ]}
                    />
                  </div>
                </label>
                <label>
                  Trailing Offset from Peak ({trailOffsetUnit === "percent" ? "% of Peak" : "USD"})
                  <div className="input-unit-row">
                    <input
                      type="number"
                      min="0.5"
                      max={trailOffsetUnit === "percent" ? 100 : undefined}
                      step="0.5"
                      required
                      value={trailOffsetUsd}
                      disabled={isVirtualOperator}
                      onChange={(e) => setTrailOffsetUsd(e.target.value)}
                      placeholder="10"
                    />
                    <CustomSelect
                      compact
                      align="right"
                      ariaLabel="Profile trailing offset unit"
                      disabled={isVirtualOperator}
                      value={trailOffsetUnit}
                      onChange={(v) => setTrailOffsetUnit(v as "usd" | "percent")}
                      options={[
                        { value: "usd", label: "USD ($)" },
                        { value: "percent", label: "% of Peak" },
                      ]}
                    />
                  </div>
                </label>
              </div>
            )}

            {(((breakevenEnabled || trailingEnabled) && p?.balance_protection_locked_floor_usd != null) ||
              p?.balance_protection_last_triggered_at) && (
              <details className="stack">
                <summary className="hint" style={{ cursor: "pointer", fontWeight: 600 }}>
                  Protection Status &amp; Trigger History
                </summary>
                {(breakevenEnabled || trailingEnabled) && p?.balance_protection_locked_floor_usd != null && (
                  <Notice kind="info">
                    Profit Lock Active — Peak P&amp;L: +${(p.balance_protection_peak_pnl_usd ?? 0).toFixed(2)} · Locked Floor: +${p.balance_protection_locked_floor_usd.toFixed(2)}
                  </Notice>
                )}

                {p?.balance_protection_last_triggered_at && (
                  <Notice kind="info">
                    Last triggered at {new Date(p.balance_protection_last_triggered_at).toLocaleString()}:{" "}
                    {p.balance_protection_last_reason}
                  </Notice>
                )}
              </details>
            )}

            {!isVirtualOperator && (
              <div className="actions end">
                <button type="submit" disabled={saveProtection.isPending || (!p?.delta_configured && (protectionEnabled || breakevenEnabled || trailingEnabled))}>
                  {saveProtection.isPending ? "Saving…" : "Save Protection Settings"}
                </button>
              </div>
            )}
          </form>
        </section>
        )}

        {activeTab === "ai" && (
        <section className="panel">
          <SectionHeading
            title="NVIDIA NIM AI Key & Model"
            description="Powers the AI Advisor across Manual Backtest, Automation, and Portfolio & Trading (build.nvidia.com/models)."
          />
          <NvidiaNimConfig profile={p} onUpdated={refreshAll} onMessage={setMsg} />
        </section>
        )}

        {activeTab === "smtp" && (
        <section className="panel">
          <SectionHeading
            title="Email Notifications & SMTP Configuration"
            description="Send rich HTML trade alerts for every live/algo execution, breakeven lock, trailing SL, stop loss, and emergency stop."
          />
          <SmtpConfigForm profile={p} onUpdated={refreshAll} onMessage={setMsg} />
        </section>
        )}

        {activeTab === "security" && (
        <>
        <section className="panel">
          <SectionHeading
            title="Workspace Operator Token"
            description="Optional admin token (API_TOKEN in .env) stored encrypted in your profile for elevated operator access."
          />
          {isVirtualOperator ? (
            <Notice kind="info">You are currently authenticated directly via the headless Workspace Operator Token.</Notice>
          ) : (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                confirm.ask(buildSaveOperatorTokenConfirm(Boolean(p?.operator_configured), () => saveOp.mutate()));
              }}
            >
              <label>
                Operator Token
                <input
                  type="password"
                  required
                  autoComplete="off"
                  value={opToken}
                  onChange={(e) => setOpToken(e.target.value)}
                  placeholder={p?.operator_valid ? "Operator token attached (enter to update)" : "Paste API_TOKEN"}
                />
              </label>
              <div className="actions">
                <button type="submit" disabled={saveOp.isPending}>
                  {saveOp.isPending ? "Verifying…" : p?.operator_configured ? "Update Operator Token" : "Add Operator Token"}
                </button>
                {p?.operator_configured && (
                  <button
                    type="button"
                    className="danger"
                    disabled={removeOp.isPending}
                    onClick={() => confirm.ask(buildRemoveOperatorTokenConfirm(() => removeOp.mutate()))}
                  >
                    Remove Operator Token
                  </button>
                )}
              </div>
            </form>
          )}
        </section>

        {!isVirtualOperator && (
          <section className="panel">
            <SectionHeading
              title="Sign-In Methods & Password"
              description="Manage your email password and Google OAuth account connection."
            />
            <div className="stack">
              <div className="actions spread">
                <div>
                  <strong>Google Account</strong>
                  <p className="hint">
                    {p?.google_linked
                      ? "Linked for one-click sign-in."
                      : providers.data?.enabled
                        ? "Not linked yet."
                        : "Ready once GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET are added in .env."}
                  </p>
                </div>
                {p?.google_linked ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => confirm.ask(buildUnlinkGoogleConfirm(handleUnlinkGoogle))}
                  >
                    Unlink Google
                  </button>
                ) : (
                  <button type="button" className="secondary" onClick={() => void handleLinkGoogle()}>
                    Link Google
                  </button>
                )}
              </div>

              <form
                className="form modal-sep"
                onSubmit={(e) => {
                  e.preventDefault();
                  confirm.ask(buildUpdatePasswordConfirm(() => savePw.mutate()));
                }}
              >
                <div className="fields">
                  <label>
                    Current Password (if set)
                    <input type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} placeholder="Leave blank if Google-only" />
                  </label>
                  <label>
                    New Password (min 8 chars)
                    <input type="password" required minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} />
                  </label>
                </div>
                <div className="actions end">
                  <button type="submit" className="secondary" disabled={savePw.isPending}>
                    {savePw.isPending ? "Updating…" : "Update Password"}
                  </button>
                </div>
              </form>
            </div>
          </section>
        )}
        </>
        )}
      </div>
      </div>
      {confirm.dialog}
    </div>
  );
}
