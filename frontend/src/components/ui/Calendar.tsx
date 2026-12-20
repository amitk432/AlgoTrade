import { validDay } from "../../utils/performanceFilters";
import { AnchoredPopover } from "./AnchoredPopover";
import { useEffect, useRef, useState } from "react";
import { CustomSelect } from "./CustomSelect";
import { Icon } from "./Icon";
import { displayDate } from "../../utils/date";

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

export type DayCoverageStatus = "available" | "ticks" | "hybrid" | "candles_1m" | "deribit_ticks" | "partial";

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
        <AnchoredPopover anchor={rootRef} label="Select date range" align="left" className="ccal-popover date-calendar" dismiss={()=>setOpen(false)}>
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
              const title = status === "partial"
                ? `${cell.iso}: Partial coverage`
                : status
                  ? `${cell.iso}: Market data available`
                  : dateStatus
                    ? `${cell.iso}: Outside archive`
                    : cell.iso;
              const dotClass = status === "partial" ? "cov-partial" : "cov-available";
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
                  {status && <i className={`cov-dot ${dotClass}`} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          {dateStatus && (
            <div className="ccal-legend">
              <span><i className="cov-dot cov-available" /> Market data available</span>
              <span className="ccal-pick-state">{picking === "start" ? "Pick start" : "Pick end"}</span>
            </div>
          )}
        </AnchoredPopover>
      )}
    </div>
  );
}

export function DateField({id, name, ariaLabel, min, max, required, value, onChange}: {
  id?: string; name?: string; ariaLabel: string; min?: string; max?: string;
  required?: boolean; value?: string; onChange?: (date: string) => void;
}) {
  const [local, setLocal] = useState("");
  const [month, setMonth] = useState<Date | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const text = value ?? local;
  const update = (next:string) => { setLocal(next); onChange?.(next); };
  useEffect(() => {
    const error = text && (!validDay(text) || (min && text < min) || (max && text > max));
    input.current?.setCustomValidity(error ? "Choose a valid date within the available range." : "");
  }, [text,min,max]);
  const year = month?.getFullYear() ?? 0;
  const index = month?.getMonth() ?? 0;
  const jump = (step:number) => setMonth(new Date(year,index+step,1));
  const close = () => { setMonth(null); anchor.current?.focus({preventScroll:true}); };
  return <span className="date-field">
    <input type="text" id={id} name={name} ref={input} aria-label={ariaLabel} placeholder="YYYY-MM-DD"
      maxLength={10} required={required} autoComplete="off" value={text} onChange={e=>update(e.target.value)}/>
    <button type="button" ref={anchor} className="icon-button" aria-expanded={!!month}
      aria-label={ariaLabel.startsWith("Start") ? "Open start calendar" : "Open end calendar"} aria-haspopup="dialog"
      onClick={()=>{
        let day = validDay(text) ? text : todayIst();
        if (max && day > max) day=max;
        if (min && day < min) day=min;
        setMonth(month ? null : new Date(day.slice(0,7)+"-01T12:00:00"));
      }}><Icon name="calendar" width="16" height="16"/></button>
    {month && <AnchoredPopover anchor={anchor} className="date-calendar" label={ariaLabel+" calendar"} dismiss={()=>setMonth(null)}>
      <div className="ccal-nav">
        <button type="button" className="icon-button" aria-label="Previous year" onClick={()=>jump(-12)}>«</button>
        <button type="button" className="icon-button" aria-label="Previous month" onClick={()=>jump(-1)}><Icon name="chevronLeft"/></button>
        <strong aria-live="polite">{MONTH_NAMES[index]} {year}</strong>
        <button type="button" className="icon-button" aria-label="Next month" onClick={()=>jump(1)}><Icon name="chevronRight"/></button>
        <button type="button" className="icon-button" aria-label="Next year" onClick={()=>jump(12)}>»</button>
      </div>
      <div className="ccal-grid">
        {WEEKDAY_HDR.map(d=><span className="ccal-dow" key={d}>{d}</span>)}
        {buildMonthCells(year,index).map((day,i)=>day ? <button type="button" key={day.iso}
          className={"ccal-day"+(day.iso===text?" is-start":"")} aria-label={day.iso} aria-pressed={day.iso===text}
          disabled={!!((max && day.iso>max)||(min && day.iso<min))}
          onClick={()=>{update(day.iso); close();}}>{day.day}</button> : <span key={i}/>)}
      </div>
      <div className="actions spread">
        <button type="button" className="ghost" onClick={()=>{update("");close();}}>Clear</button>
        <button type="button" className="secondary" onClick={close}>Close</button>
      </div>
    </AnchoredPopover>}
  </span>;
}
