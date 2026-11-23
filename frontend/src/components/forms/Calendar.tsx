import { useEffect, useId, useRef, useState } from "react";
import { displayDate, isoFromDisplay } from "./backtestDate";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
function iso(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function asDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T12:00:00");
  return iso(date) === value ? date : undefined;
}

function BacktestDateField({
  name,
  label,
  value,
  min = "",
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  min?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const isoValue = isoFromDisplay(value);
  const isoMin = isoFromDisplay(min);
  const selected = asDate(isoValue);
  const earliest = asDate(isoMin);
  useEffect(() => {
    const invalid = value && !asDate(isoValue);
    input.current?.setCustomValidity(
      invalid
        ? "Enter a valid date in DD-Mmm-YYYY format."
        : value && asDate(isoMin) && isoValue < isoMin
          ? "End date must be on or after the start date."
          : "",
    );
  }, [value, isoValue, isoMin]);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!field.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  function close() {
    input.current?.focus();
    setOpen(false);
  }
  return (
    <div
      ref={field}
      className="date-field"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          close();
        }
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="date-control">
        <input
          ref={input}
          id={id}
          required
          type="text"
          autoComplete="off"
          placeholder="DD-Mmm-YYYY"
          onBlur={() => {
            if (selected) onChange(displayDate(isoValue));
          }}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id + "-picker" : undefined}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              requestAnimationFrame(() =>
                field.current
                  ?.querySelector<HTMLButtonElement>(
                    '.rdp-day_button[tabindex="0"]',
                  )
                  ?.focus(),
              );
            }
          }}
          onFocus={() => setOpen(true)}
        />
        <input type="hidden" name={name} value={isoValue} />
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M7 3v5m10-5v5M3 11h18" />
        </svg>
      </div>
      {open && (
        <div
          id={id + "-picker"}
          role="dialog"
          aria-label={label + " calendar"}
          className="replay-calendar calendar-popover"
        >
          <DayPicker
            mode="single"
            required
            selected={selected}
            defaultMonth={
              selected && (!earliest || selected >= earliest)
                ? selected
                : earliest
            }
            disabled={earliest ? { before: earliest } : undefined}
            onSelect={(day) => {
              onChange(displayDate(iso(day)));
              close();
            }}
          />
        </div>
      )}
    </div>
  );
}

export function ReplayCalendar({
  initialStart,
}: { initialStart?: string } = {}) {
  const [end, setEnd] = useState(() =>
    displayDate(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date()),
    ),
  );
  const [start, setStart] = useState(() => {
    const [year, month] = isoFromDisplay(end).split("-").map(Number);
    return displayDate(initialStart ?? iso(new Date(year, month - 2, 1)));
  });
  return (
    <div className="straddle-fields">
      <BacktestDateField
        name="start_date"
        label="Start date"
        value={start}
        onChange={setStart}
      />
      <BacktestDateField
        name="end_date"
        label="End date"
        value={end}
        min={start}
        onChange={setEnd}
      />
    </div>
  );
}

export function ArchiveCalendar({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const selected = value ? new Date(value + "T12:00:00") : undefined;
  return (
    <details className="replay-calendar archive-calendar">
      <summary aria-label={"UTC date: " + (displayDate(value) || "All dates")}>
        {displayDate(value) || "All dates"}
      </summary>
      <div className="calendar-popover">
        <DayPicker
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date, _, __, event) => {
            onChange(date ? iso(date) : "");
            const details = event.currentTarget.closest("details");
            if (details) {
              details.open = false;
              details.querySelector("summary")?.focus();
            }
          }}
        />
        <button
          type="button"
          onClick={(e) => {
            onChange("");
            const details = e.currentTarget.closest("details");
            if (details) {
              details.open = false;
              details.querySelector("summary")?.focus();
            }
          }}
        >
          Clear date
        </button>
      </div>
    </details>
  );
}
