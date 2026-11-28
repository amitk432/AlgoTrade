import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export function CustomSelect({
  value,
  onChange,
  options,
  name,
  ariaLabel,
  placeholder = "Select…",
  disabled = false,
  compact = false,
  align = "left",
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  name?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function openMenu() {
    if (disabled) return;
    const idx = Math.max(0, options.findIndex((o) => o.value === value));
    setHighlighted(idx);
    setOpen((prev) => !prev);
  }

  function pick(next: string) {
    onChange(next);
    setOpen(false);
  }

  return (
    <div ref={rootRef} className={`cselect${compact ? " cselect-compact" : ""}${open ? " is-open" : ""}`}>
      {name && <input type="hidden" name={name} value={value} />}
      <button
        type="button"
        className="cselect-trigger secondary"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={openMenu}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) {
              openMenu();
              return;
            }
            const delta = e.key === "ArrowDown" ? 1 : -1;
            setHighlighted((i) => (i + delta + options.length) % options.length);
          } else if (e.key === "Enter" && open) {
            e.preventDefault();
            const opt = options[highlighted];
            if (opt) pick(opt.value);
          }
        }}
      >
        <span className="cselect-label">{selected?.label ?? placeholder}</span>
        <Icon name="chevronDown" width="15" height="15" className="cselect-chevron" />
      </button>
      {open && (
        <div className={`cselect-menu${align === "right" ? " is-right" : ""}`} id={listId} role="listbox" aria-label={ariaLabel}>
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`cselect-option${isSelected ? " is-selected" : ""}${idx === highlighted ? " is-active" : ""}`}
                onMouseEnter={() => setHighlighted(idx)}
                onClick={() => pick(opt.value)}
              >
                <span className="cselect-opt-main">
                  <span>{opt.label}</span>
                  {opt.description && <small>{opt.description}</small>}
                </span>
                {isSelected && <Icon name="check" width="14" height="14" className="cselect-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
