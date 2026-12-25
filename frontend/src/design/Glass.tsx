/* Warm Glass design system: the building blocks every page composes from. Styles live in design/glass.css (g-* classes).
   Presentation only: no data fetching, no trading logic. */
import { useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { PageActionSlot } from "../components/ui/PageAction";
import { Icon, type IconName } from "../components/ui/Icon";
import { formatMoney } from "../utils/finance";

export type Tone = "gain" | "loss" | "warn" | "info" | "accent" | "neutral";

export const toneOf = (v: number | null | undefined): Tone => (v == null || v === 0 ? "neutral" : v > 0 ? "gain" : "loss");

/* ---------- Numbers ---------- */

/** Dollar figure with dimmed cents. The count-up animates the whole-dollar text node only. */
export function Money({ value, signed = false, masked = false }: { value: number | null | undefined; signed?: boolean; masked?: boolean }) {
  if (masked) return <>••••••</>;
  const text = formatMoney(value, "USD", undefined, signed);
  const dot = text.lastIndexOf(".");
  return dot < 0 ? <>{text}</> : <>{text.slice(0, dot)}<span className="g-cents">{text.slice(dot)}</span></>;
}

/** Arrow + figure in gain/loss colour, e.g. "↗ 12.5% from last month". */
export function Delta({ value, suffix, children }: { value: number | null | undefined; suffix?: ReactNode; children?: ReactNode }) {
  const tone = toneOf(value);
  return (
    <span className={`g-delta is-${tone}`}>
      {tone !== "neutral" && <span className="g-delta-arrow" aria-hidden="true">{tone === "gain" ? "↗" : "↘"}</span>}
      <b>{children}</b>
      {suffix && <span className="g-delta-suffix">{suffix}</span>}
    </span>
  );
}

/* ---------- Page structure ---------- */

export type StripItem = { label: ReactNode; value: ReactNode; icon?: IconName; ring?: number };

/** Opening block of every page: date line, display title, pill actions + glass stat strip, optional hero card. */
export function PageHero({ kicker, title, subtitle, actions, strip, aside }: {
  kicker?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  strip?: StripItem[];
  aside?: ReactNode;
}) {
  return (
    <section className={aside ? "g-hero has-aside" : "g-hero"}>
      <div className="g-hero-top">
        <p className="g-hero-kicker">{kicker ?? todayLine()}</p>
        <PageActionSlot />
      </div>
      <div className="g-hero-copy">
        <h1>{title}</h1>
        {subtitle && <p className="g-hero-sub">{subtitle}</p>}
        {(actions || strip?.length) && (
          <div className="g-hero-actions">
            {actions}
            {strip && strip.length > 0 && <StatStrip items={strip} />}
          </div>
        )}
      </div>
      {aside}
    </section>
  );
}

export function todayLine() {
  return new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
}

export function StatStrip({ items }: { items: StripItem[] }) {
  return (
    <dl className="g-strip">
      {items.map((it, i) => (
        <div key={i}>
          {it.ring != null ? (
            <span className="g-ring" style={{ "--p": Math.max(0, Math.min(1, it.ring)) } as CSSProperties} aria-hidden="true" />
          ) : (
            <span className="g-strip-icon" aria-hidden="true"><Icon name={it.icon ?? "activity"} width="15" height="15" /></span>
          )}
          <dt>{it.label}</dt>
          <dd>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Big glass card with stacked sheets behind it (the hero figure of a page). */
export function HeroCard({ label, tag, value, delta, foot, live, progress }: {
  label: ReactNode; tag?: string; value: ReactNode; delta?: ReactNode; foot?: ReactNode; live?: boolean;
  /** Optional 0..1 target bar under the figure (reference: "Annual target"). */
  progress?: number;
}) {
  return (
    <aside className="g-hero-card">
      <div className="g-hero-card-head">
        <span><i className={live ? "g-dot is-live" : "g-dot"} />{label}</span>
        {tag && <em aria-hidden="true">{tag}</em>}
      </div>
      <div className="g-hero-value g-count">{value}</div>
      {delta && <div className="g-hero-delta">{delta}</div>}
      {progress != null && <span className="g-hero-progress" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%` }} /></span>}
      {foot && <small>{foot}</small>}
    </aside>
  );
}

/** Bento grid. `cols` is the desktop column template, e.g. "2fr 1fr 1fr". */
export function Bento({ cols, children, className = "" }: { cols?: string; children: ReactNode; className?: string }) {
  return <div className={`g-bento ${className}`} style={cols ? ({ "--cols": cols } as CSSProperties) : undefined}>{children}</div>;
}

/** Glass panel with header: title, subtitle, and a quiet action ("View all"). */
export function Panel({ title, subtitle, action, children, className = "", span, id }: {
  title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string; span?: number; id?: string;
}) {
  return (
    <section className={`g-panel ${className}`} style={span ? ({ gridColumn: `span ${span}` } as CSSProperties) : undefined} aria-labelledby={title ? id : undefined}>
      {(title || action) && (
        <header className="g-panel-head">
          <div>
            {title && <h2 id={id}>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action && <div className="g-panel-action">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function ViewAll({ to, children = "View all" }: { to: string; children?: ReactNode }) {
  return <Link className="g-viewall" to={to}>{children}<Icon name="arrowRight" width="13" height="13" /></Link>;
}

/** KPI card: title + icon chip, optional visual, big figure, delta line. */
export function KpiCard({ title, icon, value, delta, foot, viz, tone }: {
  title: ReactNode; icon?: IconName; value: ReactNode; delta?: ReactNode; foot?: ReactNode; viz?: ReactNode; tone?: Tone;
}) {
  return (
    <article className="g-kpi">
      <header>
        <h3>{title}</h3>
        {icon && <span className="g-chip-icon" aria-hidden="true"><Icon name={icon} width="15" height="15" /></span>}
      </header>
      {viz && <div className="g-kpi-viz">{viz}</div>}
      <div className={`g-kpi-value g-count ${tone && tone !== "neutral" ? `is-${tone}` : ""}`}>{value}</div>
      {(delta || foot) && <footer>{delta}{foot && <span>{foot}</span>}</footer>}
    </article>
  );
}

/* ---------- Lists ---------- */

/** Floating glass row (Recent Deals style). */
export function Row({ lead, title, meta, children, onClick, to, strike }: {
  lead?: ReactNode; title: ReactNode; meta?: ReactNode; children?: ReactNode; onClick?: () => void; to?: string; strike?: boolean;
}) {
  const body = (
    <>
      {lead}
      <span className="g-row-main">
        <strong className={strike ? "is-strike" : undefined}>{title}</strong>
        {meta && <small>{meta}</small>}
      </span>
      {children && <span className="g-row-end">{children}</span>}
    </>
  );
  if (to) return <Link className="g-row is-link" to={to}>{body}</Link>;
  if (onClick) return <button type="button" className="g-row is-link" onClick={onClick}>{body}</button>;
  return <div className="g-row">{body}</div>;
}

export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return <div className="g-rows" role="group" aria-label={label}>{children}</div>;
}

/** Fixed-position tooltip in a portal, so no parent (a display heading, a clipped panel) can restyle or cut it off.
    It opens below the trigger when there is less than `room` px above. */
export function useReasonTip(reason: ReactNode, room = 110) {
  const id = useId();
  const [at, setAt] = useState<{ x: number; y: number; below: boolean } | null>(null);
  const show = (el: HTMLElement) => {
    if (!reason) return;
    const r = el.getBoundingClientRect();
    setAt({ x: Math.min(Math.max(r.left + r.width / 2, 150), innerWidth - 150), y: r.top < room ? r.bottom + 8 : r.top - 8, below: r.top < room });
  };
  const hide = () => setAt(null);
  return {
    props: {
      "aria-describedby": id,
      onMouseEnter: (e: { currentTarget: HTMLElement }) => show(e.currentTarget),
      onMouseLeave: hide,
      onFocus: (e: { currentTarget: HTMLElement }) => show(e.currentTarget),
      onBlur: hide,
      onKeyDown: (e: { key: string }) => { if (e.key === "Escape") hide(); },
    },
    node: (
      <>
        <span id={id} hidden>{reason}</span>
        {at && createPortal(
          <span role="tooltip" className={`g-reason${at.below ? " is-below" : ""}`} style={{ left: at.x, top: at.y }}>{reason}</span>,
          document.body,
        )}
      </>
    ),
  };
}

/** Status pill. Pass `reason` to explain the status in a tooltip on hover and keyboard focus. */
export function Pill({ tone = "neutral", children, dot = true, reason, className }: { tone?: Tone; children: ReactNode; dot?: boolean; reason?: ReactNode; className?: string }) {
  const cls = className ?? `g-pill is-${tone}`;
  const tip = useReasonTip(reason);
  if (!reason) return <span className={cls}>{dot && <i aria-hidden="true" />}{children}</span>;
  return (
    <span className={`${cls} has-reason`} tabIndex={0} {...tip.props}>
      {dot && <i aria-hidden="true" />}{children}
      {tip.node}
    </span>
  );
}

const HUES = [168, 24, 268, 205, 340, 45, 120];
export function Avatar({ name, src, size = 34, title }: { name: string; src?: string | null; size?: number; title?: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = name.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "·";
  const hue = HUES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
  if (src && !imgFailed) {
    return (
      <span className="g-avatar has-img" title={title ?? name} style={{ "--h": hue, width: size, height: size } as CSSProperties}>
        <img src={src} alt={title ?? name} loading="lazy" referrerPolicy="no-referrer" onError={() => setImgFailed(true)} />
      </span>
    );
  }
  return <span className="g-avatar" title={title ?? name} style={{ "--h": hue, width: size, height: size } as CSSProperties} aria-hidden="true">{initials}</span>;
}

/** Empty / loading state inside a panel. */
export function Empty({ icon = "info", title, detail, action }: { icon?: IconName; title: ReactNode; detail?: ReactNode; action?: ReactNode }) {
  return (
    <div className="g-empty">
      <span className="g-chip-icon" aria-hidden="true"><Icon name={icon} width="18" height="18" /></span>
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
      {action}
    </div>
  );
}

/* ---------- Small visuals (SVG, drawn by MotionLayer on entry) ---------- */

export function Sparkline({ data, height = 64, label }: { data: number[]; height?: number; label?: string }) {
  const id = useId().replace(/:/g, "");
  const pts = data.length > 1 ? data : [0, 0];
  const min = Math.min(...pts), max = Math.max(...pts), w = 200, h = height;
  const span = max - min || 1;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - 6 - ((v - min) / span) * (h - 14)]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const [lx, ly] = xy[xy.length - 1];
  return (
    <svg className="g-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity=".35" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="g-spark-area" d={`${line}L${w},${h}L0,${h}Z`} fill={`url(#${id})`} />
      <path className="g-spark-line" d={line} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" pathLength={1} />
      <circle cx={lx} cy={ly} r="3.5" className="g-spark-dot" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Little capsule bars with labels (Deals Won style); the last bar is highlighted. */
export function MiniBars({ data, labels }: { data: number[]; labels?: string[] }) {
  const max = Math.max(1, ...data.map(Math.abs));
  return (
    <div className="g-minibars" aria-hidden="true">
      {data.map((v, i) => (
        <span key={i} className={i === data.length - 1 ? "is-last" : v < 0 ? "is-neg" : undefined}>
          <i style={{ height: `${Math.max(8, (Math.abs(v) / max) * 100)}%` }} />
          {labels?.[i] && <small>{labels[i]}</small>}
        </span>
      ))}
    </div>
  );
}

/** Half-circle gauge with tick marks (Win Rate style). value 0..1 */
export function Gauge({ value, label }: { value: number | null; label?: string }) {
  const v = value == null ? 0 : Math.max(0, Math.min(1, value));
  const r = 34, c = Math.PI * r;
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const a = Math.PI * (1 - i / 10);
    return [44 + Math.cos(a) * 25, 44 - Math.sin(a) * 25, 44 + Math.cos(a) * 29, 44 - Math.sin(a) * 29];
  });
  const end = Math.PI * (1 - v);
  return (
    <svg className="g-gauge" viewBox="0 0 88 50" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d="M10 44a34 34 0 0 1 68 0" className="g-gauge-track" />
      <path d="M10 44a34 34 0 0 1 68 0" className="g-gauge-fill" style={{ strokeDasharray: `${c * v} ${c}` }} />
      {ticks.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="g-gauge-tick" />)}
      {value != null && <circle cx={44 + Math.cos(end) * r} cy={44 - Math.sin(end) * r} r="4" className="g-gauge-knob" />}
    </svg>
  );
}

/** Segmented progress (Avg Deal Size style). value 0..1 */
export function SegBar({ value, segments = 24, label }: { value: number; segments?: number; label?: string }) {
  const on = Math.round(Math.max(0, Math.min(1, value)) * segments);
  return (
    <div className="g-segbar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      {Array.from({ length: segments }, (_, i) => <i key={i} className={i < on ? "is-on" : undefined} />)}
    </div>
  );
}

export type BarPoint = { label: string; value: number; detail?: string };

const MAX_THINBARS = 120;

/** Bucket dense bar series (e.g. 1,000+ backtest sessions) so bars never overflow horizontally or collapse below 1px. */
function bucketThinBars(data: BarPoint[]): BarPoint[] {
  if (data.length <= MAX_THINBARS) return data;
  const size = Math.ceil(data.length / MAX_THINBARS);
  const out: BarPoint[] = [];
  for (let i = 0; i < data.length; i += size) {
    const slice = data.slice(i, i + size);
    const value = slice.reduce((sum, pt) => sum + pt.value, 0);
    const first = slice[0];
    const last = slice[slice.length - 1];
    out.push({
      label: slice.length === 1 || first.label === last.label ? first.label : `${first.label} – ${last.label}`,
      value,
      detail: slice.length === 1 ? first.detail : `${slice.length} trades`,
    });
  }
  return out;
}

/** Dense thin-bar chart with a floating dark tooltip (Revenue Overview style). Negative values point down in loss colour. */
export function ThinBars({ data, format, height = 220, axisLabels, mark }: {
  data: BarPoint[]; format: (v: number) => string; height?: number; axisLabels?: string[];
  /** Index of a bar to accent (e.g. the ATM strike); it also holds the resting tooltip. */
  mark?: number;
}) {
  const bars = useMemo(() => (mark == null ? bucketThinBars(data) : data), [data, mark]);
  const rest = mark != null && mark >= 0 ? mark : bars.length ? bars.length - 1 : null;
  const [hover, setHover] = useState<number | null>(rest);
  const { max, min } = useMemo(() => ({ max: Math.max(0, ...bars.map((d) => d.value)), min: Math.min(0, ...bars.map((d) => d.value)) }), [bars]);
  const span = max - min || 1;
  const zero = (max / span) * 100;
  const cur = hover != null ? bars[hover] : null;
  const dense = bars.length > 60;
  return (
    <div className="g-thinbars" style={{ height }} onMouseLeave={() => setHover(rest)}>
      <div className={`g-thinbars-plot${dense ? " is-dense" : ""}`} style={{ "--zero": `${zero}%` } as CSSProperties}>
        {bars.map((d, i) => {
          const hgt = (Math.abs(d.value) / span) * 100;
          return (
            <button
              type="button"
              key={i}
              className={`g-thinbar ${d.value < 0 ? "is-neg" : ""} ${i === hover ? "is-hover" : ""} ${i === mark ? "is-mark" : ""}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              aria-label={`${d.label}: ${format(d.value)}`}
            >
              <i style={d.value < 0 ? { top: `${zero}%`, height: `${hgt}%` } : { bottom: `${100 - zero}%`, height: `${hgt}%` }} />
            </button>
          );
        })}
        {cur && hover != null && (
          <div
            className="g-tip"
            role="status"
            // Keep the tooltip inside the plot: anchor left/right near the edges.
            style={{ left: `${((hover + 0.5) / bars.length) * 100}%`, transform: `translate(${hover / bars.length > 0.7 ? "-100%" : hover / bars.length < 0.3 ? "0" : "-50%"}, -8px)` }}
          >
            <strong className={cur.value < 0 ? "is-loss" : undefined}>{format(cur.value)}</strong>
            <small>{cur.label}{cur.detail ? ` · ${cur.detail}` : ""}</small>
          </div>
        )}
      </div>
      {axisLabels && <div className="g-axis">{axisLabels.map((l, i) => <span key={i}>{l}</span>)}</div>}
    </div>
  );
}

/** Segmented control (pills), the reference's "Year ▾" and tab groups. */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly { value: T; label: ReactNode }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="g-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/* ---------- Reference-pass visuals ---------- */

export type Slice = { label: string; value: number; color: string };

/** Ring chart with a total in the middle and a percentage legend (Lead Sources style). */
export function Donut({ slices, total, caption }: { slices: Slice[]; total: ReactNode; caption: ReactNode }) {
  const sum = slices.reduce((a, s) => a + s.value, 0) || 1;
  const r = 42, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="g-donut">
      <div className="g-donut-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r={r} className="g-donut-track" />
          {slices.map((s) => {
            const len = (s.value / sum) * c;
            const el = <circle key={s.label} cx="50" cy="50" r={r} className="g-donut-seg" stroke={s.color}
              strokeDasharray={`${Math.max(0, len - 2.5)} ${c}`} strokeDashoffset={-offset} />;
            offset += len;
            return el;
          })}
        </svg>
        <div className="g-donut-center"><b className="g-count">{total}</b><small>{caption}</small></div>
      </div>
      <ul className="g-donut-legend">
        {slices.map((s) => (
          <li key={s.label}><i style={{ background: s.color }} />{s.label}<b>{((s.value / sum) * 100).toFixed(1)}%</b></li>
        ))}
      </ul>
    </div>
  );
}

export type StackPoint = { label: string; sub?: string; parts: number[]; highlight?: boolean };

/** Stacked capsule bars per period (Sales Activity style). `colors` maps to parts bottom→top. */
export function StackedBars({ data, colors, height = 170, describe }: {
  data: StackPoint[]; colors: string[]; height?: number; describe: (p: StackPoint) => string;
}) {
  const max = Math.max(1, ...data.map((d) => d.parts.reduce((a, b) => a + b, 0)));
  return (
    <div className="g-stack" style={{ height }}>
      {data.map((d, i) => (
        <div key={i} className={d.highlight ? "g-stack-col is-now" : "g-stack-col"} title={describe(d)} aria-label={describe(d)} role="img">
          <div className="g-stack-bar">
            {d.parts.map((v, j) => v > 0 && (
              <i key={j} style={{ height: `${(v / max) * 100}%`, background: colors[j] }} />
            ))}
          </div>
          {d.sub && <small>{d.sub}</small>}
          <span>{d.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Slim rounded progress bar. value 0..1 */
export function Progress({ value, tone = "accent" }: { value: number; tone?: Tone }) {
  return <span className={`g-progress is-${tone}`} aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} /></span>;
}

/** "3h ago" style relative time. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
