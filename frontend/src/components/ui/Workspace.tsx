import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { isAxiosError } from "axios";
import { Icon, type IconName } from "./Icon";

export function Tabs({ label, items, current }: {
  label: string; items: { to: string; label: string }[]; current: string;
}) {
  return <nav className="tabs" aria-label={label}>
    {items.map(({ to, label }) => <Link key={to} to={to} aria-current={to === current ? "page" : undefined}>{label}</Link>)}
  </nav>;
}

export function InfoTip({ text, label = "More information" }: { text: string; label?: string }) {
  return (
    <span className="info-tip-wrap">
      <button type="button" className="info-tip-btn" aria-label={label}>
        <Icon name="info" width="13" height="13" />
      </button>
      <span className="info-tip-bubble" role="tooltip">
        {text}
      </span>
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
      <header
        className="panel-head"
        style={{ cursor: "pointer", userSelect: "none", marginBottom: open ? undefined : 0 }}
        onClick={() => setOpen((prev) => !prev)}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
          <span style={{ marginTop: "3px", color: "var(--muted)" }}>
            <Icon name={open ? "chevronDown" : "chevronRight"} width="16" height="16" />
          </span>
          <div>
            <h2>{title}</h2>
            {description && <p>{description}</p>}
          </div>
        </div>
        <div className="actions" onClick={(e) => e.stopPropagation()}>
          {action}
          <button
            type="button"
            className="secondary"
            style={{ padding: "4px 10px", fontSize: "0.78rem" }}
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? "Hide" : "Show"}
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
    return <DataState kind="error" title={accountAccess ? "Sign-in required" : "Operator access required"}
      detail={`Click Sign In in the top bar and save a valid ${accountAccess ? "access" : "operator"} token for this session.`} />;
  }
  return <DataState kind="error" title={title} detail={requestError(error, "Try again to reload this section.")}
    action={<button className="secondary" type="button" onClick={retry}><Icon name="refresh" width="16" height="16" /> Retry</button>} />;
}

export function requestError(error: unknown, fallback: string) {
  if (!isAxiosError(error)) return fallback;
  const status = error.response?.status;
  if (status === 401 || status === 403) return "Click Sign In in the top bar to save a valid operator token and try again.";
  if (!error.response) return "The application server could not be reached. Try again.";
  const detail = error.response.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && typeof detail[0]?.msg === "string") {
    const field = detail[0]?.loc?.at(-1);
    const message = detail[0].msg.replace(/^Value error, /, "");
    return typeof field === "string" ? `${field.replaceAll("_", " ")} — ${message}` : message;
  }
  return fallback;
}
