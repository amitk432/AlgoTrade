import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES_ALL = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
const QUICK_TIMES = [
  { label: "09:30", value: "09:30" },
  { label: "10:00", value: "10:00" },
  { label: "12:00", value: "12:00" },
  { label: "15:30", value: "15:30" },
  { label: "17:30 Exp", value: "17:30" },
  { label: "21:30", value: "21:30" },
  { label: "22:00", value: "22:00" },
];

export function CustomTimePicker({
  value,
  onChange,
  name,
  ariaLabel,
  placeholder = "17:30 expiry",
  allowClear = false,
  required = false,
  contextBadge,
  align = "left",
}: {
  value: string;
  onChange: (value: string) => void;
  name?: string;
  ariaLabel?: string;
  placeholder?: string;
  allowClear?: boolean;
  required?: boolean;
  contextBadge?: string;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setManual(value);
  }, [open, value]);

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

  const [hh, mm] = /^\d{2}:\d{2}$/.test(value) ? value.split(":") : ["17", "30"];

  function setHour(nextH: string) {
    onChange(`${nextH}:${mm}`);
  }

  function setMinute(nextM: string) {
    onChange(`${hh}:${nextM}`);
  }

  function applyTyped(text: string) {
    setManual(text);
    const trimmed = text.trim();
    if (!trimmed && allowClear) {
      onChange("");
      return;
    }
    if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
      onChange(trimmed);
    }
  }

  return (
    <div ref={rootRef} className={`ctime${open ? " is-open" : ""}`}>
      {name && <input type="hidden" name={name} value={value} required={required} />}
      <button
        type="button"
        className="ctime-trigger secondary"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="clock" width="15" height="15" className="ctime-icon" />
        <span className={`ctime-val${value ? "" : " is-placeholder"}`}>
          {value || placeholder}
        </span>
        {contextBadge && <span className="ctime-badge">{contextBadge}</span>}
        <Icon name="chevronDown" width="14" height="14" className="cselect-chevron" />
      </button>
      {open && (
        <div className={`popover ctime-popover${align === "right" ? " is-right" : ""}`} role="dialog" aria-label={ariaLabel ?? "Select IST time"}>
          <div className="ctime-top">
            <input
              type="text"
              inputMode="numeric"
              className="ctime-input mono"
              value={manual}
              placeholder="HH:MM (24h)"
              aria-label="Enter 24-hour time"
              onChange={(e) => applyTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  setOpen(false);
                }
              }}
            />
            {allowClear && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                17:30 Exp
              </button>
            )}
            <button type="button" className="chip-btn" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
          <div className="ctime-presets" role="group" aria-label="Common IST session times">
            {QUICK_TIMES.map((preset) => (
              <button
                key={preset.value}
                type="button"
                className={`chip-btn${value === preset.value ? " is-selected" : ""}`}
                onClick={() => {
                  onChange(preset.value);
                  setOpen(false);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="ctime-cols">
            <div>
              <span className="ctime-col-title">Hour (IST)</span>
              <div className="ctime-list" role="listbox" aria-label="Hour">
                {HOURS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    role="option"
                    aria-selected={h === hh && Boolean(value)}
                    className={`ctime-cell${h === hh && value ? " is-selected" : ""}`}
                    onClick={() => setHour(h)}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="ctime-col-title">Minute</span>
              <div className="ctime-list" role="listbox" aria-label="Minute">
                {MINUTES_ALL.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="option"
                    aria-selected={m === mm && Boolean(value)}
                    className={`ctime-cell${m === mm && value ? " is-selected" : ""}`}
                    onClick={() => setMinute(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
