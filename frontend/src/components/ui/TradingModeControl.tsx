import { useEffect, useRef, useState } from "react";
import type { UserProfile } from "../../api/authApi";
import { setTradingMode, type TradingMode } from "../../api/profileApi";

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
  if (!user?.delta_configured) return { text: "DISCONNECTED", cls: "pill" };
  const protectionOn = Boolean(
    user.balance_protection_enabled || user.balance_protection_breakeven_enabled || user.balance_protection_trailing_enabled,
  );
  if (mode === "read_only") return { text: protectionOn ? "READ ONLY · PROTECTION DEGRADED" : "READ ONLY", cls: "pill pill-warn" };
  if (mode === "live") return { text: "LIVE TRADING ON", cls: "pill pill-loss" };
  return { text: isOperator ? "CLOSE ONLY (operator)" : "LIVE TRADING OFF · CLOSE ONLY", cls: "pill pill-accent" };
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
  const [pending, setPending] = useState<TradingMode | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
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

  async function apply(mode: TradingMode) {
    setError("");
    if (mode === "live" && typed.trim() !== CONFIRMATION) {
      setError(`Type ${CONFIRMATION} to confirm.`);
      return;
    }
    setSaving(true);
    try {
      await setTradingMode(mode, mode === "live" ? typed.trim() : undefined);
      setPending(null);
      setTyped("");
      setOpen(false);
      onChanged();
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail || "Could not change trading mode.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`${badge.cls} pill-btn`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Trading permission for this app's use of your Delta API key"
      >
        {badge.text}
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
                  checked={(pending ?? current) === m.mode}
                  disabled={!canChange || saving}
                  onChange={() => {
                    setError("");
                    if (m.mode === current) setPending(null);
                    else setPending(m.mode);
                  }}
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
          {pending && pending !== "live" && (
            <div className="notif-item">
              <p>{pending === "read_only" ? "App-managed protective exits will be blocked, including for open positions." : "New exposure will be blocked. Authorized reduce-only exits remain available."}</p>
              <button type="button" disabled={saving} onClick={() => void apply(pending)}>Confirm {pending === "read_only" ? "read only" : "close only"}</button>
              <button type="button" className="secondary" disabled={saving} onClick={() => setPending(null)}>Cancel</button>
            </div>
          )}
          {pending === "live" && (
            <div className="notif-item">
              <label htmlFor="live-confirm">
                Real money: type <strong>{CONFIRMATION}</strong> to enable.
              </label>
              <input
                id="live-confirm"
                value={typed}
                autoComplete="off"
                onChange={(e) => setTyped(e.target.value)}
                placeholder={CONFIRMATION}
              />
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" className="danger" disabled={saving || typed.trim() !== CONFIRMATION} onClick={() => void apply("live")}>
                  {saving ? "Checking key…" : "Enable live trading"}
                </button>
                <button type="button" className="secondary" onClick={() => { setPending(null); setTyped(""); setError(""); }}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {error && <span role="alert" className="pill pill-loss">{error}</span>}
        </div>
      )}
    </div>
  );
}
