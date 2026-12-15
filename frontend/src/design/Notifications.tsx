/* Bell + notification centre: live algo events and protection alerts, newest first, with an unread badge. */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { listAlgos } from "../api/algoApi";
import { Icon, type IconName } from "../components/ui/Icon";
import { ago } from "./Glass";

export interface StatusNote { id: string; title: string; detail: string; tone?: "warn" | "gain" | "neutral"; to?: string }
export interface EventNote { id: string; title: string; detail: string; at: string; icon: IconName; tone: "loss" | "gain" | "warn" | "neutral"; to: string }

const SEEN_KEY = "delta-notif-seen-at";
const human = (v: string) => v.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

function eventLook(type: string): { icon: IconName; tone: EventNote["tone"]; label: string } {
  const e = type.toLowerCase();
  if (/error|fail|reject/.test(e)) return { icon: "warning", tone: "loss", label: human(e.replace(/^error_?/, "")) || "Error" };
  if (/exit|close|stop|take_profit/.test(e)) return { icon: "flag", tone: "gain", label: human(e) };
  if (/entry|enter|open|fill/.test(e)) return { icon: "zap", tone: "neutral", label: "Entry placed" };
  if (/skip|wait|filter/.test(e)) return { icon: "clock", tone: "warn", label: human(e) };
  return { icon: "activity", tone: "neutral", label: human(e) };
}

export function NotificationCenter({
  enabled, status, protectionEvent, hideDetails, actionEvents,
}: {
  enabled: boolean;
  actionEvents: EventNote[];
  status: StatusNote[];
  protectionEvent: { at: string; reason: string } | null;
  hideDetails: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(() => Number(localStorage.getItem(SEEN_KEY) || 0));
  const wrap = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // Same key as the dashboard and algo desk, so this shares their cache instead of adding requests.
  const algos = useQuery({ queryKey: ["algo-strategies"], queryFn: listAlgos, enabled, refetchInterval: 60_000, staleTime: 30_000 });

  const names = new Map((algos.data?.algos ?? []).map((a) => [a.id, a.name]));
  const events: EventNote[] = [
    ...actionEvents,
    ...(protectionEvent ? [{
      id: "prot-trigger", title: "Portfolio protection triggered", detail: protectionEvent.reason,
      at: protectionEvent.at, icon: "shield" as IconName, tone: "loss" as const, to: "/portfolio-risk",
    }] : []),
    ...(algos.data?.logs ?? []).filter((l) => l.created_at).map((l) => {
      const look = eventLook(l.event_type);
      return {
        id: `log-${l.id}`,
        title: `${names.get(l.algo_id) ?? `Algo #${l.algo_id}`}: ${look.label.toLowerCase()}`,
        detail: l.details || (l.mode === "live" ? "Live" : "Paper"),
        at: l.created_at!, icon: look.icon, tone: look.tone, to: "/algo-trade",
      };
    }),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 30);

  const unread = events.filter((e) => Date.parse(e.at) > seenAt).length;

  useEffect(() => {
    if (!open) return;
    const now = Date.now();
    localStorage.setItem(SEEN_KEY, String(now));
    const t = setTimeout(() => setSeenAt(now), 1500); // keep "new" dots visible briefly while the panel is open
    const onDoc = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => { clearTimeout(t); setSeenAt(now); document.removeEventListener("mousedown", onDoc); window.removeEventListener("keydown", onKey); };
  }, [open]);

  const go = (to?: string) => { if (to) { setOpen(false); navigate(to); } };

  return (
    <div className="notif-wrap notification-center" ref={wrap}>
      <button
        type="button"
        className="g-round"
        onClick={() => setOpen((o) => !o)}
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        aria-expanded={open}
        title="Notifications"
      >
        <Icon name="bell" width="18" height="18" />
        {unread > 0 && <span className="notif-badge" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="notif-popover g-notif" role="dialog" aria-label="Notifications">
          <header className="g-notif-head">
            <strong>Notifications</strong>
            {unread > 0 && <span className="g-notif-count">{unread} new</span>}
            <button type="button" className="icon-button" aria-label="Close notifications" onClick={() => setOpen(false)}>
              <Icon name="close" width="14" height="14" />
            </button>
          </header>

          <div className="g-notif-scroll">
            {events.length === 0 ? (
              <p className="g-notif-empty">{algos.isPending && enabled ? "Loading activity…" : "No activity yet. Algo entries, exits and protection alerts appear here."}</p>
            ) : (
              <ol className="g-notif-list">
                {events.map((n) => {
                  const fresh = Date.parse(n.at) > seenAt;
                  return (
                    <li key={n.id}>
                      <button type="button" className={`g-notif-item${fresh ? " is-new" : ""}`} onClick={() => go(n.to)}>
                        <span className={`g-notif-icon is-${n.tone}`}><Icon name={n.icon} width="14" height="14" /></span>
                        <span className="g-notif-body">
                          <span className="g-notif-title">{n.title}</span>
                          <span className="g-notif-detail">{hideDetails && n.id === "prot-trigger" ? "Details hidden" : n.detail}</span>
                        </span>
                        <time className="g-notif-time" dateTime={n.at} title={new Date(n.at).toLocaleString()}>{ago(n.at)}</time>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}

            {status.length > 0 && (
              <section className="g-notif-status" aria-label="Account status">
                <h3>Account status</h3>
                {status.map((s) => (
                  <button type="button" key={s.id} className="g-notif-item is-status" onClick={() => go(s.to)}>
                    <span className={`g-notif-dot is-${s.tone ?? "neutral"}`} aria-hidden="true" />
                    <span className="g-notif-body">
                      <span className="g-notif-title">{s.title}</span>
                      <span className="g-notif-detail">{hideDetails && s.id.startsWith("prot-") ? "Protection details hidden" : s.detail}</span>
                    </span>
                  </button>
                ))}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
