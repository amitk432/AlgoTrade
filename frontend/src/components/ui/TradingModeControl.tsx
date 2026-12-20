import { useEffect, useRef, useState } from "react";
import type { UserProfile } from "../../api/authApi";
import { setTradingMode, type TradingMode } from "../../api/profileApi";
import { useConfirmDialog } from "./ConfirmDialog";

const CONFIRMATION = "ENABLE LIVE TRADING";

const MODES: { mode: TradingMode; label: string; detail: string }[] = [
  {
    mode: "close_only",
    label: "Close only (live trading off)",
    detail: "No new trades or algo entries. Protective reduce-only exits, stop-loss and trailing protection keep working.",
  },
  {
    mode: "live",
    label: "Live trading on",
    detail: "Manual orders and live algos may open positions with real money, subject to risk checks.",
  },
  {
    mode: "read_only",
    label: "Read only",
    detail: "No orders, edits or cancels at all. App-managed stop-loss and trailing exits CANNOT execute.",
  },
];

function badgeFor(user: UserProfile | null, isOperator: boolean) {
  const mode = user?.trading_mode ?? "close_only";
  if (!user?.delta_configured) return { text: "DISCONNECTED", compact: "Offline", cls: "pill" };
  const protectionOn = Boolean(
    user.balance_protection_enabled || user.balance_protection_breakeven_enabled || user.balance_protection_trailing_enabled,
  );
  if (mode === "read_only") return { compact: protectionOn ? "Read only ⚠" : "Read only", text: protectionOn ? "READ ONLY · PROTECTION DEGRADED" : "READ ONLY", cls: "pill pill-warn" };
  if (mode === "live") return { text: "LIVE TRADING ON", compact: "LIVE", cls: "pill pill-loss" };
  return { compact: "Close only", text: isOperator ? "CLOSE ONLY (operator)" : "LIVE TRADING OFF · CLOSE ONLY", cls: "pill pill-accent" };
}

export default function TradingModeControl({
  user,
  isOperator,
  onChanged,
}: {
  user: UserProfile | null;
  isOperator: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const confirm = useConfirmDialog();
  const wrapRef = useRef<HTMLDivElement>(null);
  const current = user?.trading_mode ?? "close_only";
  const badge = badgeFor(user, isOperator);
  const canChange = Boolean(user?.delta_configured) && !(isOperator && !user?.email);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  function promptModeChange(targetMode: TradingMode) {
    if (targetMode === current || !canChange) return;
    setOpen(false);
    const currentLabel = MODES.find((m) => m.mode === current)?.label ?? current;
    const targetMeta = MODES.find((m) => m.mode === targetMode);

    if (targetMode === "live") {
      confirm.ask({
        tone: "danger",
        icon: "zap",
        badge: "REAL MONEY",
        title: "Enable Live Trading",
        description: "Allow manual orders and active live strategies to trade real funds on Delta Exchange India.",
        details: [
          { label: "Current Mode", value: currentLabel },
          { label: "Target Mode", value: "LIVE TRADING ON", tone: "loss" },
          { label: "API Key", value: user?.delta_key_hint ?? "Configured", tone: "mono" },
          {
            label: "Protection",
            value: user?.balance_protection_enabled ? "Armed" : "Disabled",
            tone: user?.balance_protection_enabled ? "gain" : "warn",
          },
        ],
        note: "Orders executed in LIVE mode carry real financial risk. Stop-loss and reduce-only exits remain active.",
        requireText: CONFIRMATION,
        requireTextHint: (
          <>
            Type <strong className="mono">{CONFIRMATION}</strong> to confirm real-money trading
          </>
        ),
        confirmLabel: "Enable Live Trading",
        busyLabel: "Checking key…",
        errorFallback: "Could not enable live trading.",
        onConfirm: async () => {
          await setTradingMode("live", CONFIRMATION);
          onChanged();
        },
      });
      return;
    }

    if (targetMode === "read_only") {
      confirm.ask({
        tone: "danger",
        icon: "shield",
        badge: "EXITS BLOCKED",
        title: "Switch to Read-Only Mode",
        description: "Prevent the app from placing, editing, or cancelling any orders on Delta Exchange.",
        details: [
          { label: "Current Mode", value: currentLabel },
          { label: "Target Mode", value: "READ ONLY", tone: "warn" },
        ],
        note: "Warning: App-managed Stop-Loss, Breakeven, and Trailing Protection exits CANNOT execute while Read Only is enabled.",
        confirmLabel: "Confirm Read Only",
        busyLabel: "Updating mode…",
        errorFallback: "Could not change trading mode.",
        onConfirm: async () => {
          await setTradingMode("read_only");
          onChanged();
        },
      });
      return;
    }

    confirm.ask({
      tone: "warning",
      icon: "shield",
      badge: "SAFE MODE",
      title: "Switch to Close-Only Mode",
      description: targetMeta?.detail ?? "Block new entries while keeping protective exits active.",
      details: [
        { label: "Current Mode", value: currentLabel },
        { label: "Target Mode", value: "CLOSE ONLY", tone: "accent" },
      ],
      note: "New exposure and live algo entries will be blocked. Authorized reduce-only exits and Balance Protection remain active.",
      confirmLabel: "Confirm Close Only",
      busyLabel: "Updating mode…",
      errorFallback: "Could not change trading mode.",
      onConfirm: async () => {
        await setTradingMode("close_only");
        onChanged();
      },
    });
  }

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`${badge.cls} pill-btn`}
        aria-label={badge.text}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Trading permission for this app's use of your Delta API key"
      >
        <span className="mode-full">{badge.text}</span>
        <span className="mode-compact">{badge.compact}</span>
      </button>
      {open && (
        <div className="notif-popover" role="dialog" aria-label="Trading permission">
          <strong style={{ fontSize: "var(--text-sm)" }}>Trading permission</strong>
          <span className="muted">
            Controls what this app may do with your Delta API key. It does not change the key's permissions on Delta.
          </span>
          {!canChange && (
            <span className="muted">
              {user?.delta_configured
                ? "Operator mode is set by the OPERATOR_TRADING_MODE environment variable."
                : "Connect a Delta API key to enable trading."}
            </span>
          )}
          {MODES.map((m) => (
            <div key={m.mode} className="notif-item">
              <label style={{ display: "flex", gap: "8px", alignItems: "flex-start", cursor: canChange ? "pointer" : "default" }}>
                <input
                  type="radio"
                  name="trading-mode"
                  checked={current === m.mode}
                  disabled={!canChange}
                  onChange={() => promptModeChange(m.mode)}
                />
                <span>
                  <strong>{m.label}</strong>
                  {m.mode === current && <span className="muted"> · current</span>}
                  <br />
                  <span className="muted">{m.detail}</span>
                </span>
              </label>
            </div>
          ))}
        </div>
      )}
      {confirm.dialog}
    </div>
  );
}
