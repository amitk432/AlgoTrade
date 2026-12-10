import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { Notice, requestError, useDialogA11y } from "./Workspace";

export type ConfirmTone = "danger" | "warning" | "primary";

export interface ConfirmDetailItem {
  label: string;
  value: ReactNode;
  tone?: "gain" | "loss" | "warn" | "accent" | "mono";
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  tone?: ConfirmTone;
  icon?: IconName;
  badge?: string;
  details?: ConfirmDetailItem[];
  note?: ReactNode;
  confirmLabel?: string;
  busyLabel?: string;
  cancelLabel?: string;
  requireText?: string;
  requireTextHint?: ReactNode;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

const DEFAULT_ICON: Record<ConfirmTone, IconName> = {
  danger: "warning",
  warning: "shield",
  primary: "zap",
};

/**
 * Reusable confirmation pop-up styled with Trading Desk theme tokens.
 * Renders via a portal above parent modals and traps Escape / Tab cleanly.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  tone = "primary",
  icon,
  badge,
  details,
  note,
  confirmLabel = "Confirm",
  busyLabel = "Processing…",
  cancelLabel = "Cancel",
  requireText,
  requireTextHint,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState("");
  const dialogRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const descId = useId();
  const inputId = useId();

  useEffect(() => {
    if (!open) setTyped("");
  }, [open, title, requireText]);

  const safeClose = useCallback(() => {
    if (!busy) onCancel();
  }, [busy, onCancel]);

  useDialogA11y(open, safeClose, dialogRef, busy);

  // Capture Escape ahead of underlying modals (e.g. ProfileModals / Strategy Drawer) so only this dialog closes.
  useEffect(() => {
    if (!open) return;
    function onCaptureKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (!busy) onCancel();
    }
    window.addEventListener("keydown", onCaptureKeyDown, true);
    return () => window.removeEventListener("keydown", onCaptureKeyDown, true);
  }, [open, busy, onCancel]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const trimmedReq = requireText?.trim();
  const blocked = Boolean(trimmedReq && typed.trim().toUpperCase() !== trimmedReq.toUpperCase());
  const resolvedIcon = icon ?? DEFAULT_ICON[tone];
  const roleAttr = tone === "danger" || tone === "warning" ? "alertdialog" : "dialog";

  const confirmBtnClass =
    tone === "danger"
      ? "danger solid"
      : tone === "warning"
        ? "confirm-btn-warn"
        : "";

  const badgeToneClass =
    tone === "danger"
      ? "pill pill-loss"
      : tone === "warning"
        ? "pill pill-warn"
        : "pill pill-accent";

  const content = (
    <div
      className="modal-backdrop confirm-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className={`panel modal-dialog confirm-dialog confirm-tone-${tone}`}
        role={roleAttr}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
      >
        <header className="modal-head confirm-head">
          <div className="confirm-head-main">
            <span className={`confirm-badge confirm-badge-${tone}`} aria-hidden="true">
              <Icon name={resolvedIcon} width="18" height="18" />
            </span>
            <div className="confirm-head-copy">
              <div className="confirm-title-row">
                <h2 id={titleId}>{title}</h2>
                {badge && <span className={badgeToneClass}>{badge}</span>}
              </div>
              {description && (
                <p id={descId} className="hint confirm-desc">
                  {description}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={safeClose}
            aria-label="Close confirmation"
            disabled={busy}
          >
            <Icon name="close" width="18" height="18" />
          </button>
        </header>

        {details && details.length > 0 && (
          <dl className="confirm-details">
            {details.map((item, idx) => (
              <div key={`${item.label}-${idx}`} className="confirm-detail-cell">
                <dt>{item.label}</dt>
                <dd
                  className={[
                    item.tone === "gain"
                      ? "gain"
                      : item.tone === "loss"
                        ? "loss"
                        : item.tone === "warn"
                          ? "warn"
                          : item.tone === "accent"
                            ? "accent"
                            : "",
                    item.tone === "mono" ? "mono" : "num",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {note && (
          <div className={`confirm-note confirm-note-${tone}`}>
            <Icon name={tone === "primary" ? "info" : "warning"} width="16" height="16" />
            <div>{note}</div>
          </div>
        )}

        {trimmedReq && (
          <label className="confirm-verify-field" htmlFor={inputId}>
            <span>
              {requireTextHint ?? (
                <>
                  Type <strong className="mono">{trimmedReq}</strong> to confirm
                </>
              )}
            </span>
            <input
              id={inputId}
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={trimmedReq}
              autoComplete="off"
              autoFocus
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !blocked && !busy) {
                  e.preventDefault();
                  void onConfirm();
                }
              }}
            />
          </label>
        )}

        {error && <Notice kind="error">{error}</Notice>}

        <footer className="actions spread confirm-actions">
          <button
            type="button"
            className="secondary"
            onClick={safeClose}
            disabled={busy}
            autoFocus={tone === "danger" && !trimmedReq}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={confirmBtnClass || undefined}
            onClick={() => void onConfirm()}
            disabled={busy || blocked}
            autoFocus={tone !== "danger" && !trimmedReq}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );

  return createPortal(content, document.body);
}

export interface ConfirmRequest {
  title: string;
  description?: ReactNode;
  tone?: ConfirmTone;
  icon?: IconName;
  badge?: string;
  details?: ConfirmDetailItem[];
  note?: ReactNode;
  confirmLabel?: string;
  busyLabel?: string;
  cancelLabel?: string;
  requireText?: string;
  requireTextHint?: ReactNode;
  errorFallback?: string;
  onConfirm: () => unknown | Promise<unknown>;
}

/**
 * Stateful hook returning `{ ask, close, dialog }`.
 * Supports both synchronous callbacks (closing immediately) and async promises
 * (showing busy state + inline errors cleanly inside the confirmation dialog).
 */
export function useConfirmDialog() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = useCallback((next: ConfirmRequest) => {
    setError(null);
    setBusy(false);
    setRequest(next);
  }, []);

  const close = useCallback(() => {
    if (busy) return;
    setError(null);
    setRequest(null);
  }, [busy]);

  const handleConfirm = useCallback(async () => {
    if (!request || busy) return;
    try {
      const result = request.onConfirm();
      if (result && typeof (result as Promise<unknown>).then === "function") {
        setBusy(true);
        setError(null);
        await result;
      }
      setBusy(false);
      setError(null);
      setRequest(null);
    } catch (err) {
      setBusy(false);
      setError(requestError(err, request.errorFallback ?? "Action failed. Review details and try again."));
    }
  }, [request, busy]);

  const dialog = (
    <ConfirmDialog
      open={Boolean(request)}
      title={request?.title ?? ""}
      description={request?.description}
      tone={request?.tone}
      icon={request?.icon}
      badge={request?.badge}
      details={request?.details}
      note={request?.note}
      confirmLabel={request?.confirmLabel}
      busyLabel={request?.busyLabel}
      cancelLabel={request?.cancelLabel}
      requireText={request?.requireText}
      requireTextHint={request?.requireTextHint}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onCancel={close}
    />
  );

  return { ask, close, isOpen: Boolean(request), dialog };
}
