import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon, type IconName } from "./Icon";

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  icon: IconName;
  to?: string;
  action?: () => void;
}

export function CommandPalette({
  open,
  onClose,
  extraCommands = [],
}: {
  open: boolean;
  onClose: () => void;
  extraCommands?: PaletteCommand[];
}) {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const commands = extraCommands;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const dialog = inputRef.current?.closest("dialog");
    dialog?.showModal();
    inputRef.current?.focus();
    return () => dialog?.close();
  }, [open]);

  if (!open) return null;

  function runCommand(cmd: PaletteCommand) {
    if (cmd.to) navigate(cmd.to);
    if (cmd.action) cmd.action();
    onClose();
  }

  return (
    <dialog className="panel modal-dialog palette-dialog command-dialog" aria-label="Command palette"
      onCancel={onClose} onClick={event => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      }}>
        <div className="palette-search">
          <Icon name="search" width="16" height="16" />
          <input
            ref={inputRef}
            type="search" aria-label="Search workspaces and actions"
            placeholder="Jump to module or action… (Esc to close)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.querySelector("button")?.focus();
              }
              if (e.key === "Enter" && filtered.length > 0) {
                e.preventDefault();
                runCommand(filtered[0]);
              }
            }}
          />
        </div>
        <div className="palette-list" ref={listRef} onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          const next = index + (event.key === "ArrowDown" ? 1 : -1);
          (buttons[next] ?? inputRef.current)?.focus();
        }}>
          {filtered.length === 0 ? (
            <p className="hint" style={{ padding: "var(--s3)" }}>No matching commands.</p>
          ) : (
            filtered.map((cmd) => (
              <button
                key={cmd.id}
                type="button"
                className="palette-item"
                onClick={() => runCommand(cmd)}
              >
                <Icon name={cmd.icon} width="15" height="15" />
                <span>{cmd.label}</span>
                <small>{cmd.group}</small>
              </button>
            ))
          )}
        </div>
    </dialog>
  );
}
