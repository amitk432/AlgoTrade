import type { ConfirmRequest } from "../ui/ConfirmDialog";

export interface BalanceProtectionSummaryInput {
  wasEnabled: boolean;
  protectionEnabled: boolean;
  maxLossValue: string;
  maxLossUnit: "usd" | "percent";
  breakevenEnabled: boolean;
  breakevenActivation: string;
  breakevenUnit: "usd" | "percent";
  breakevenProfit: string;
  trailingEnabled: boolean;
  trailActivation: string;
  trailActivateUnit: "usd" | "percent";
  trailOffset: string;
  trailOffsetUnit: "usd" | "percent";
}

export function buildBalanceProtectionConfirm(
  input: BalanceProtectionSummaryInput,
  onConfirm: () => unknown | Promise<unknown>,
): ConfirmRequest {
  const turningOff = input.wasEnabled && !input.protectionEnabled;
  const maxLossText =
    input.maxLossUnit === "percent"
      ? `-${input.maxLossValue || "10"}% Day Capital`
      : `-$${input.maxLossValue || "50"} USD`;
  const beText = input.breakevenEnabled
    ? `${input.breakevenUnit === "percent" ? `${input.breakevenActivation}% of TP` : `+$${input.breakevenActivation}`} -> Fees + $${input.breakevenProfit}`
    : "Disabled";
  const trailText = input.trailingEnabled
    ? `${input.trailActivateUnit === "percent" ? `${input.trailActivation}% of TP` : `+$${input.trailActivation}`} -> -${input.trailOffsetUnit === "percent" ? `${input.trailOffset}% Peak` : `$${input.trailOffset}`}`
    : "Disabled";

  return {
    tone: turningOff ? "danger" : "warning",
    icon: "shield",
    badge: turningOff ? "DISABLING GUARD" : "RISK GUARDRAILS",
    title: turningOff ? "Disable Portfolio Balance Protection?" : "Save Portfolio Balance Protection",
    description: turningOff
      ? "Hard loss auto-liquidation will be turned OFF across all open Delta Exchange positions."
      : "Apply updated 250 ms server-side loss limit, breakeven lock, and trailing stop-loss rules.",
    details: [
      {
        label: "Balance Protection",
        value: input.protectionEnabled ? "Enabled" : "Disabled",
        tone: input.protectionEnabled ? "gain" : "loss",
      },
      { label: "Max Loss Limit", value: input.protectionEnabled ? maxLossText : "Off", tone: input.protectionEnabled ? "loss" : undefined },
      { label: "Portfolio Breakeven", value: beText, tone: input.breakevenEnabled ? "accent" : undefined },
      { label: "Portfolio Trailing SL", value: trailText, tone: input.trailingEnabled ? "gain" : undefined },
    ],
    note: turningOff
      ? "Warning: Without Balance Protection, open positions rely solely on strategy-level or exchange-side stop orders."
      : "Takes effect immediately across all active Delta positions on this account.",
    confirmLabel: turningOff ? "Disable Protection" : "Save Risk Rules",
    onConfirm,
  };
}

export function buildRemoveDeltaKeyConfirm(
  keyHint: string | null | undefined,
  onConfirm: () => unknown | Promise<unknown>,
): ConfirmRequest {
  return {
    tone: "danger",
    icon: "key",
    badge: "CREDENTIAL VAULT",
    title: "Remove Delta Exchange API Key?",
    description: `Delete saved API credentials${keyHint ? ` (${keyHint})` : ""} from your encrypted profile vault.`,
    note: "Portfolio Overview sync, Active Positions, live manual orders, live algos, and Balance Protection will stop immediately.",
    confirmLabel: "Remove Delta Key",
    onConfirm,
  };
}

export function buildReplaceDeltaKeyConfirm(
  keyHint: string | null | undefined,
  onConfirm: () => unknown | Promise<unknown>,
): ConfirmRequest {
  return {
    tone: "warning",
    icon: "key",
    badge: "KEY ROTATION",
    title: "Replace Saved Delta API Key?",
    description: `Verify the new credentials and overwrite your existing key${keyHint ? ` (${keyHint})` : ""}.`,
    note: "Live orders, active position sync, and Balance Protection will immediately switch to the new credentials.",
    confirmLabel: "Verify & Replace Key",
    onConfirm,
  };
}

export function buildRemoveOperatorTokenConfirm(onConfirm: () => unknown | Promise<unknown>): ConfirmRequest {
  return {
    tone: "danger",
    icon: "lock",
    badge: "SECURITY",
    title: "Detach Workspace Operator Token?",
    description: "Remove the saved API_TOKEN from your profile.",
    note: "Multi-range archive sweeps and operator-level workspace tools will require re-attaching a valid token.",
    confirmLabel: "Detach Operator Token",
    onConfirm,
  };
}

export function buildSaveOperatorTokenConfirm(
  replacing: boolean,
  onConfirm: () => unknown | Promise<unknown>,
): ConfirmRequest {
  return {
    tone: "warning",
    icon: "lock",
    badge: "SECURITY",
    title: replacing ? "Replace Workspace Operator Token?" : "Attach Workspace Operator Token?",
    description: "The API_TOKEN is verified, then stored with your profile.",
    note: replacing
      ? "The current token stops working for this account immediately. Archive sweeps and operator tools use the new one."
      : "Grants operator-level workspace tools (archive sync, multi-range sweeps) to this account.",
    confirmLabel: replacing ? "Replace Token" : "Attach Token",
    busyLabel: "Verifying…",
    errorFallback: "Operator token could not be verified.",
    onConfirm,
  };
}

export function buildReplaceAiKeyConfirm(onConfirm: () => unknown | Promise<unknown>): ConfirmRequest {
  return {
    tone: "warning",
    icon: "key",
    badge: "AI PROVIDER",
    title: "Replace NVIDIA NIM API Key?",
    description: "The saved key is overwritten with the one you entered.",
    note: "AI Advisor and dashboard insights use the new key from the next request. The old key cannot be recovered here.",
    confirmLabel: "Replace Key",
    onConfirm,
  };
}

export function buildUnlinkGoogleConfirm(onConfirm: () => unknown | Promise<unknown>): ConfirmRequest {
  return {
    tone: "warning",
    icon: "user",
    badge: "SIGN-IN METHOD",
    title: "Unlink Google Account?",
    description: "Disconnect Google OAuth one-click login from your Delta Research account.",
    note: "Ensure you have an active email password set so you do not get locked out of your account.",
    confirmLabel: "Unlink Google",
    busyLabel: "Unlinking…",
    errorFallback: "Could not unlink Google account.",
    onConfirm,
  };
}

export function buildUpdatePasswordConfirm(onConfirm: () => unknown | Promise<unknown>): ConfirmRequest {
  return {
    tone: "warning",
    icon: "lock",
    badge: "SECURITY",
    title: "Update Account Password?",
    description: "Replace your sign-in password across your Delta Research profile.",
    confirmLabel: "Update Password",
    onConfirm,
  };
}

export function buildChangeMarginModeConfirm(label: string, onConfirm: () => unknown | Promise<unknown>): ConfirmRequest {
  return {
    tone: "warning",
    icon: "shield",
    badge: "DELTA ACCOUNT",
    title: `Switch Delta account to ${label}?`,
    description: `Changes the margin mode of your whole Delta Exchange account to ${label} right now.`,
    note: "Delta may refuse while positions or orders are open. Live algos still switch the account to their own margin mode 1–2 minutes before each entry.",
    confirmLabel: `Switch to ${label}`,
    onConfirm,
  };
}
