import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Icon, type IconName } from "../components/ui/Icon";

export type TopLink = { to: string; label: string; detail?: string; icon: IconName; active: boolean };
export type TopEntry = { label: string; to?: string; onClick?: () => void; active: boolean; items?: TopLink[] };

/** Centered glass capsule nav. Single links route directly; groups open a glass menu (click, Escape and outside-click close it).
 *  The sliding active pill (.g-nav-indicator) is placed by MotionLayer. */
export function TopNav({ entries }: { entries: TopEntry[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  const location = useLocation();

  useEffect(() => setOpen(null), [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <nav ref={ref} className="g-nav" aria-label="Workspace">
      {entries.map((e) =>
        e.items ? (
          <div key={e.label} className="g-nav-item">
            <button
              type="button"
              className={e.active ? "g-nav-link is-active" : "g-nav-link"}
              aria-expanded={open === e.label}
              aria-haspopup="true"
              onClick={() => setOpen((o) => (o === e.label ? null : e.label))}
            >
              {e.label}
              <Icon name="chevronDown" width="13" height="13" />
            </button>
            {open === e.label && (
              <div className="g-menu" role="menu" aria-label={e.label}>
                {e.items.map((it) => (
                  <Link key={it.to} to={it.to} role="menuitem" aria-current={it.active ? "page" : undefined}>
                    <span><Icon name={it.icon} width="15" height="15" /></span>
                    <strong>{it.label}</strong>
                    {it.detail && <small>{it.detail}</small>}
                  </Link>
                ))}
              </div>
            )}
          </div>
        ) : e.onClick ? (
          <button
            key={e.label}
            type="button"
            className={e.active ? "g-nav-link is-active" : "g-nav-link"}
            onClick={e.onClick}
          >
            {e.label}
          </button>
        ) : (
          <Link key={e.label} to={e.to!} className={e.active ? "g-nav-link is-active" : "g-nav-link"} aria-current={e.active ? "page" : undefined}>
            {e.label}
          </Link>
        ),
      )}
    </nav>
  );
}
