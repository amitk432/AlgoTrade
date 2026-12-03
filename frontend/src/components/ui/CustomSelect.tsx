import { type CSSProperties, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((opt) => opt.value === value);

  useLayoutEffect(() => {
    if (!open) return;
    function updatePosition() {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const gap = 6;
      const estHeight = Math.min(256, options.length * 40 + 12);
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < estHeight && rect.top > estHeight;
      const minW = Math.max(rect.width, compact ? 112 : 168);
      const style: CSSProperties = {
        position: "fixed",
        zIndex: 400,
        minWidth: `${minW}px`,
        top: openUp ? "auto" : `${rect.bottom + gap}px`,
        bottom: openUp ? `${window.innerHeight - rect.top + gap}px` : "auto",
      };
      if (align === "right") {
        style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
        style.left = "auto";
      } else {
        style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - minW - 8))}px`;
        style.right = "auto";
      }
      setMenuStyle(style);
    }
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, align, compact, options.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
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
        ref={triggerRef}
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
      {open && menuStyle && createPortal(
        <div
          ref={menuRef}
          className={`cselect-menu cselect-portal${align === "right" ? " is-right" : ""}`}
          style={menuStyle}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          onClick={(e) => e.stopPropagation()}
        >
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
        </div>,
        document.body,
      )}
    </div>
  );
}
