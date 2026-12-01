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
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const commands = useMemo<PaletteCommand[]>(() => [
    { id: "nav-dash", label: "Dashboard", group: "Navigation", icon: "grid", to: "/" },
    { id: "nav-bt", label: "Strategy Backtest", group: "Research", icon: "sliders", to: "/backtesting" },
    { id: "nav-ob", label: "Option Buying", group: "Research", icon: "zap", to: "/option-buying" },
    { id: "nav-opt", label: "Parameter Optimization", group: "Research", icon: "layers", to: "/automation" },
    { id: "nav-cmp", label: "Strategy Comparison", group: "Research", icon: "activity", to: "/compare" },
    { id: "nav-qlab", label: "Quantitative Research Lab", group: "Research", icon: "sliders", to: "/quant-lab" },
    { id: "nav-data", label: "Historical Data Explorer", group: "Research", icon: "database", to: "/data-explorer" },
    { id: "nav-algo", label: "Algo Trading", group: "Trading", icon: "zap", to: "/algo-trade" },
    { id: "nav-port", label: "Portfolio Overview", group: "Portfolio", icon: "portfolio", to: "/portfolio" },
    { id: "nav-pos", label: "Live Positions", group: "Portfolio", icon: "activity", to: "/portfolio/active" },
    { id: "nav-hist", label: "Trade History", group: "Portfolio", icon: "history", to: "/portfolio/history" },
    { id: "nav-chain", label: "Option Chain", group: "Portfolio", icon: "search", to: "/portfolio/chain" },
    { id: "nav-risk", label: "Portfolio Risk Center", group: "Portfolio", icon: "shield", to: "/risk" },
    { id: "nav-jrn", label: "Trading Journal", group: "Portfolio", icon: "edit", to: "/journal" },
    { id: "nav-prof", label: "Settings & Protection", group: "Settings", icon: "shield", to: "/profile" },
    { id: "nav-health", label: "System Health", group: "Settings", icon: "server", to: "/system-health" },
    ...extraCommands,
  ], [extraCommands]);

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
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  function runCommand(cmd: PaletteCommand) {
    if (cmd.to) navigate(cmd.to);
    if (cmd.action) cmd.action();
    onClose();
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section className="panel modal-dialog palette-dialog" role="dialog" aria-modal="true" aria-label="Command Palette">
        <div className="palette-search">
          <Icon name="search" width="16" height="16" />
          <input
            ref={inputRef}
            type="search"
            placeholder="Jump to module or action… (Esc to close)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filtered.length > 0) {
                e.preventDefault();
                runCommand(filtered[0]);
              }
            }}
          />
        </div>
        <div className="palette-list">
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
      </section>
    </div>
  );
}
