import { useEffect, useRef, useState } from "react";
import { CustomSelect } from "../ui/CustomSelect";
import { Icon } from "../ui/Icon";
import { displayDate } from "./backtestDate";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAY_HDR = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function toIso(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function shiftDays(iso: string, delta: number) {
  const [y, m, d] = iso.split("-").map(Number);
  return toIso(new Date(y, m - 1, d + delta));
}

function todayIst() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function buildMonthCells(year: number, monthIndex: number) {
  const first = new Date(year, monthIndex, 1);
  const offset = (first.getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: ({ day: number; iso: string } | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      day: d,
      iso: `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    });
  }
  return cells;
}

export type DayCoverageStatus = "ticks" | "hybrid" | "candles_1m" | "deribit_ticks" | "partial";

export function ReplayCalendar({
  initialStart,
  initialEnd,
  minDate,
  maxDate,
  dateStatus,
  valueStart,
  valueEnd,
  onRangeChange,
}: {
  initialStart?: string;
  initialEnd?: string;
  minDate?: string;
  maxDate?: string;
  dateStatus?: Record<string, DayCoverageStatus>;
  valueStart?: string;
  valueEnd?: string;
  onRangeChange?: (start: string, end: string) => void;
} = {}) {
  const [today] = useState(todayIst);
  const [startEdit, setStart] = useState<string>();
  const [endEdit, setEnd] = useState<string>();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState<"start" | "end">("start");
  const [hoverIso, setHoverIso] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const [initY, initM] = (initialEnd || today).split("-").map(Number);
  const start = valueStart ?? startEdit ?? (initialStart || toIso(new Date(initY, initM - 2, 1)));
  const end = valueEnd ?? endEdit ?? (initialEnd || today);

  const effectiveAnchor = picking === "start" ? start : end;
  const anchorParts = (effectiveAnchor || end || today).split("-").map(Number);
  const [viewYear, setViewYear] = useState(anchorParts[0] || 2026);
  const [viewMonth, setViewMonth] = useState((anchorParts[1] || 11) - 1);

  useEffect(() => {
    const parts = (end || start || today).split("-").map(Number);
    if (parts[0] && parts[1]) {
      setViewYear(parts[0]);
      setViewMonth(parts[1] - 1);
    }
  }, [end, start, today]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.(".cselect-portal")) return;
      if (!rootRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function commitRange(nextStart: string, nextEnd: string) {
    setStart(nextStart);
    setEnd(nextEnd);
    onRangeChange?.(nextStart, nextEnd);
  }

  function handleDayClick(iso: string) {
    if (picking === "start") {
      if (end && iso > end) {
        commitRange(iso, iso);
      } else {
        commitRange(iso, end || iso);
      }
      setPicking("end");
    } else {
      if (iso < start) {
        commitRange(iso, start);
      } else {
        commitRange(start, iso);
      }
      setPicking("start");
      setOpen(false);
    }
  }

  function stepMonth(delta: number) {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }

  const ceiling = maxDate || initialEnd || today;
  const floor = minDate || initialStart || "2020-02-04";
  const presets = [
    { label: "7D", start: shiftDays(ceiling, -6), end: ceiling },
    { label: "30D", start: shiftDays(ceiling, -29), end: ceiling },
    { label: "90D", start: shiftDays(ceiling, -89), end: ceiling },
    { label: "1Y", start: shiftDays(ceiling, -364), end: ceiling },
    { label: "YTD", start: `${ceiling.slice(0, 4)}-01-01`, end: ceiling },
    { label: "All", start: floor, end: ceiling },
  ];

  const minY = Math.min(2020, Number(floor.slice(0, 4)) || 2020);
  const maxY = Math.max(2026, Number(ceiling.slice(0, 4)) || 2026);
  const yearOptions = Array.from({ length: maxY - minY + 1 }, (_, i) => ({
    value: String(minY + i),
    label: String(minY + i),
  }));
  const monthOptions = MONTH_NAMES.map((m, i) => ({ value: String(i), label: m.slice(0, 3) }));

  const cells = buildMonthCells(viewYear, viewMonth);
  const previewEnd = picking === "end" && hoverIso && hoverIso >= start ? hoverIso : end;
  const previewStart = picking === "end" && hoverIso && hoverIso < start ? hoverIso : start;

  return (
    <div ref={rootRef} className={`ccal${open ? " is-open" : ""}`}>
      <input type="hidden" name="start_date" value={start} />
      <input type="hidden" name="end_date" value={end} />
      <div className="ccal-inputs">
        <div className="ccal-field">
          <span className="ccal-sub">Start</span>
          <button
            type="button"
            className={`ccal-trigger secondary${open && picking === "start" ? " is-active" : ""}`}
            aria-label="Start date"
            onClick={() => {
              setPicking("start");
              setOpen(true);
              const [y, m] = (start || ceiling).split("-").map(Number);
              if (y && m) { setViewYear(y); setViewMonth(m - 1); }
            }}
          >
            <Icon name="calendar" width="14" height="14" className="ctime-icon" />
            <span className="ccal-date-text">{start ? displayDate(start) : "Select"}</span>
          </button>
        </div>
        <div className="ccal-field">
          <span className="ccal-sub">End</span>
          <button
            type="button"
            className={`ccal-trigger secondary${open && picking === "end" ? " is-active" : ""}`}
            aria-label="End date"
            onClick={() => {
              setPicking("end");
              setOpen(true);
              const [y, m] = (end || ceiling).split("-").map(Number);
              if (y && m) { setViewYear(y); setViewMonth(m - 1); }
            }}
          >
            <Icon name="calendar" width="14" height="14" className="ctime-icon" />
            <span className="ccal-date-text">{end ? displayDate(end) : "Select"}</span>
          </button>
        </div>
      </div>
      {open && (
        <div className="popover ccal-popover" role="dialog" aria-label="Select date range">
          <div className="ccal-presets" role="group" aria-label="Quick date presets">
            {presets.map((p) => {
              const s = p.start < floor ? floor : p.start;
              const active = s === start && p.end === end;
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`chip-btn${active ? " is-selected" : ""}`}
                  onClick={() => {
                    commitRange(s, p.end);
                    setPicking("start");
                    setOpen(false);
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="ccal-nav">
            <button type="button" className="icon-button" aria-label="Previous month" onClick={() => stepMonth(-1)}>
              <Icon name="chevronLeft" width="16" height="16" />
            </button>
            <div className="ccal-selects">
              <CustomSelect
                compact
                ariaLabel="Month"
                value={String(viewMonth)}
                options={monthOptions}
                onChange={(val) => setViewMonth(Number(val))}
              />
              <CustomSelect
                compact
                ariaLabel="Year"
                value={String(viewYear)}
                options={yearOptions}
                onChange={(val) => setViewYear(Number(val))}
              />
            </div>
            <button type="button" className="icon-button" aria-label="Next month" onClick={() => stepMonth(1)}>
              <Icon name="chevronRight" width="16" height="16" />
            </button>
          </div>
          <div className="ccal-grid" role="grid" aria-label={`${MONTH_NAMES[viewMonth]} ${viewYear}`}>
            {WEEKDAY_HDR.map((d) => <span key={d} className="ccal-dow">{d}</span>)}
            {cells.map((cell, idx) => {
              if (!cell) return <span key={`empty-${idx}`} className="ccal-pad" />;
              const status = dateStatus?.[cell.iso];
              const isStart = cell.iso === start;
              const isEnd = cell.iso === end;
              const disabled = Boolean((minDate && cell.iso < minDate) || (maxDate && cell.iso > maxDate));
              const inRange = Boolean(previewStart && previewEnd && cell.iso >= previewStart && cell.iso <= previewEnd);
              const title = status === "ticks" ? `${cell.iso}: Delta raw ticks (17:30 IST expiry)`
                : status === "hybrid" ? `${cell.iso}: Delta ticks + 1m candle fallback`
                : status === "candles_1m" ? `${cell.iso}: Delta 1m option candles`
                : status === "deribit_ticks" ? `${cell.iso}: Deribit USD-converted ticks (13:30 IST expiry)`
                : dateStatus ? `${cell.iso}: Outside archive` : cell.iso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={disabled}
                  title={title}
                  className={`ccal-day${isStart ? " is-start" : ""}${isEnd ? " is-end" : ""}${inRange && !isStart && !isEnd ? " is-inrange" : ""}`}
                  onMouseEnter={() => { if (!disabled) setHoverIso(cell.iso); }}
                  onClick={() => { if (!disabled) handleDayClick(cell.iso); }}
                >
                  <span>{cell.day}</span>
                  {status && <i className={`cov-dot cov-${status}`} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          {dateStatus && (
            <div className="ccal-legend">
              <span><i className="cov-dot cov-deribit_ticks" /> Deribit (2020–23)</span>
              <span><i className="cov-dot cov-ticks" /> Delta Ticks</span>
              <span><i className="cov-dot cov-hybrid" /> Hybrid</span>
              <span><i className="cov-dot cov-candles_1m" /> 1m Candles</span>
              <span className="ccal-pick-state">{picking === "start" ? "Pick start" : "Pick end"}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
