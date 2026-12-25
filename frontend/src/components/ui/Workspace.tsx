import { RefreshButton } from "./RefreshButton";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { isAxiosError } from "axios";
import { Icon, type IconName } from "./Icon";
import { useReasonTip } from "../../design/Glass";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isTopDialog(container: HTMLElement) {
  const layers = Array.from(document.querySelectorAll("body > .modal-backdrop"));
  const top = layers.filter((layer) => layer.classList.contains("confirm-backdrop")).at(-1) ?? layers.at(-1);
  return top?.contains(container) && !document.querySelector("dialog:modal");
}

/** Trap Tab focus, handle Escape (unless locked), and restore focus to the trigger when a modal closes. */
export function useDialogA11y(
  open: boolean,
  onClose: () => void,
  dialogRef: RefObject<HTMLElement | null>,
  locked = false,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = dialogRef.current;
    const raf = requestAnimationFrame(() => {
      if (!container || !isTopDialog(container)) return;
      if (container.contains(document.activeElement)) return;
      const preferred =
        container.querySelector<HTMLElement>("[autofocus]") ??
        container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      preferred?.focus();
    });

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !container || !isTopDialog(container)) return;
      if (event.key === "Escape") {
        if (!locked) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey) {
        if (!container.contains(document.activeElement) || document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!container.contains(document.activeElement) || document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      if (opener && opener.isConnected) opener.focus();
    };
  }, [open, dialogRef, locked]);
}

export function Tabs({ label, items, current }: {
  label: string; items: { to: string; label: string }[]; current: string;
}) {
  return <nav className="tabs" aria-label={label}>
    {items.map(({ to, label }) => <Link key={to} to={to} aria-current={to === current ? "page" : undefined}>{label}</Link>)}
  </nav>;
}

export function InfoTip({ text, label = "More information" }: { text: string; label?: string }) {
  const tip = useReasonTip(text);
  return (
    <span className="info-tip-wrap">
      <button type="button" className="info-tip-btn" aria-label={label} {...tip.props}>
        <Icon name="info" width="13" height="13" />
      </button>
      {tip.node}
    </span>
  );
}

export function SectionHeading({ title, description, action, id }: {
  title: ReactNode; description?: ReactNode; action?: ReactNode; id?: string;
}) {
  return <header className="panel-head">
    <div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>
    {action && <div className="actions">{action}</div>}
  </header>;
}

export function CollapsiblePanel({
  title,
  description,
  action,
  defaultOpen = false,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="panel">
      <header className="panel-head">
        <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
        <div className="actions">{action}
          <button type="button" className="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}<Icon name={open ? "chevronDown" : "chevronRight"} width="14" height="14" />
          </button>
        </div>
      </header>
      {open && children}
    </section>
  );
}

export function Notice({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  const icons: Record<typeof kind, IconName> = { error: "warning", success: "check", info: "info" };
  return <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>
    <Icon name={icons[kind]} width="18" height="18" /><div>{children}</div>
  </div>;
}

export function DataState({ title, detail, kind = "empty", action }: {
  title: string; detail?: string; kind?: "empty" | "error" | "loading"; action?: ReactNode;
}) {
  return <div className={`data-state data-state-${kind}`} role={kind === "error" ? "alert" : "status"}>
    {kind === "loading" && <div className="skeleton" aria-hidden="true"><i /><i /><i /></div>}
    <strong className={kind === "loading" ? "sr-only" : undefined}>{title}</strong>
    {detail && <p>{detail}</p>}
    {action}
  </div>;
}

export function DataError({ error, retry, title, accountAccess = false }: {
  error: unknown; retry: () => void; title: string; accountAccess?: boolean;
}) {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status === 401 || status === 403) {
    return <DataState kind="error" title={status === 401 ? "Sign-in required" : "Access restricted"}
      detail={status === 401 ? "Sign in again to restore this session." : accountAccess ? "This account cannot access these records." : "This operation requires additional permissions."} />;
  }
  return <DataState kind="error" title={title} detail={requestError(error, "Try again to reload this section.")}
    action={<RefreshButton className="secondary" iconSize={16} onClick={retry}>Retry</RefreshButton>} />;
}

export function requestError(error: unknown, fallback: string) {
  if (!isAxiosError(error)) return fallback;
  const status = error.response?.status;
  if (status === 403) return "This account does not have permission for this action.";
  if (!error.response) return "The application server could not be reached. Try again.";
  const detail = error.response.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && typeof detail[0]?.msg === "string") {
    const field = detail[0]?.loc?.at(-1);
    const message = detail[0].msg.replace(/^Value error, /, "");
    return typeof field === "string" ? `${field.replaceAll("_", " ")} — ${message}` : message;
  }
  if (status && status >= 500) {
    return `Server temporarily unavailable (HTTP ${status}). Please try again in a few seconds.`;
  }
  return fallback;
}
