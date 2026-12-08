/* ============================================================================
   Delta Research Terminal — Command Palette
   ⌘K quick navigation
   ============================================================================ */

import React, { useState, useRef, useEffect, useMemo, createContext, useContext, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from './Icon';
import { Search, X, ChevronRight } from 'lucide-react';
import { animateIfAllowed, fadeInScale } from '../../utils/gsap';

interface CommandItem {
  id: string;
  label: string;
  group?: string;
  icon?: IconName;
  to?: string;
  action?: () => void;
  shortcut?: string;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  extraCommands?: CommandItem[];
}

const DEFAULT_COMMANDS: CommandItem[] = [
  // Navigation
  { id: '/', label: 'Dashboard', group: 'Navigation', icon: 'grid', to: '/' },
  { id: '/dashboard', label: 'Dashboard', group: 'Navigation', icon: 'grid', to: '/dashboard' },
  { id: '/backtesting', label: 'BTC Backtest', group: 'Navigation', icon: 'sliders', to: '/backtesting' },
  { id: '/backtesting?asset=gold-options', label: 'Gold Options Backtest', group: 'Navigation', icon: 'sliders', to: '/backtesting?asset=gold-options' },
  { id: '/backtesting?asset=gold', label: 'Gold Futures Backtest', group: 'Navigation', icon: 'sliders', to: '/backtesting?asset=gold' },
  { id: '/algo-trade?asset=btc', label: 'BTC Algo Trading', group: 'Navigation', icon: 'zap', to: '/algo-trade?asset=btc' },
  { id: '/algo-trade?asset=gold', label: 'Gold Algo Trading', group: 'Navigation', icon: 'play', to: '/algo-trade?asset=gold' },
  { id: '/portfolio/active', label: 'Open Positions', group: 'Navigation', icon: 'activity', to: '/portfolio/active' },
  { id: '/portfolio', label: 'Portfolio Overview', group: 'Navigation', icon: 'portfolio', to: '/portfolio' },
  { id: '/portfolio/history', label: 'Trade History', group: 'Navigation', icon: 'history', to: '/portfolio/history' },
  { id: '/risk', label: 'Risk Center', group: 'Navigation', icon: 'shield', to: '/risk' },
  { id: '/profile', label: 'Settings', group: 'Navigation', icon: 'key', to: '/profile' },
  { id: '/system-health', label: 'System Health', group: 'Navigation', icon: 'server', to: '/system-health' },

  // Actions
  { id: 'ticket', label: 'Open live order ticket', group: 'Actions', icon: 'portfolio', to: '/portfolio/active?view=ticket' },
  { id: 'ledger', label: 'Inspect daily balance ledger', group: 'Actions', icon: 'history', to: '/portfolio?view=ledger' },
  { id: 'protection', label: 'Configure balance protection', group: 'Actions', icon: 'shield', to: '/profile?section=protection' },
];

interface CommandPaletteContextValue {
  open: boolean;
  openPalette: () => void;
  closePalette: () => void;
  togglePalette: () => void;
  registerCommands: (commands: CommandItem[]) => void;
  unregisterCommands: (ids: string[]) => void;
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null);

export function CommandPaletteProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [extraCommands, setExtraCommands] = useState<CommandItem[]>([]);

  const openPalette = useCallback(() => setOpen(true), []);
  const closePalette = useCallback(() => setOpen(false), []);
  const togglePalette = useCallback(() => setOpen((o) => !o), []);
  const registerCommands = useCallback((commands: CommandItem[]) => {
    setExtraCommands((prev) => [...prev, ...commands]);
  }, []);
  const unregisterCommands = useCallback((ids: string[]) => {
    setExtraCommands((prev) => prev.filter((c) => !ids.includes(c.id)));
  }, []);

  return (
    <CommandPaletteContext.Provider
      value={{ open, openPalette, closePalette, togglePalette, registerCommands, unregisterCommands }}
    >
      {children}
      <CommandPalette open={open} onClose={closePalette} extraCommands={extraCommands} />
    </CommandPaletteContext.Provider>
  );
}

export function useCommandPalette() {
  const context = useContext(CommandPaletteContext);
  if (!context) {
    throw new Error('useCommandPalette must be used within a CommandPaletteProvider');
  }
  return context;
}

export function CommandPalette({ open, onClose, extraCommands = [] }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<HTMLDivElement>(null);

  const allCommands = useMemo(
    () => [...DEFAULT_COMMANDS, ...extraCommands],
    [extraCommands]
  );

  const filteredCommands = useMemo(() => {
    if (!query) return allCommands;
    const lower = query.toLowerCase();
    return allCommands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(lower) ||
        cmd.group?.toLowerCase().includes(lower) ||
        cmd.id.toLowerCase().includes(lower)
    );
  }, [allCommands, query]);

  const groupedCommands = useMemo(() => {
    const groups: Record<string, CommandItem[]> = {};
    filteredCommands.forEach((cmd) => {
      const group = cmd.group || 'Other';
      if (!groups[group]) groups[group] = [];
      groups[group].push(cmd);
    });
    return groups;
  }, [filteredCommands]);

  const flatCommands = useMemo(() => {
    const flat: CommandItem[] = [];
    Object.entries(groupedCommands).forEach(([group, commands]) => {
      flat.push({ id: `__group_${group}`, label: group, group: '__group__' } as CommandItem);
      commands.forEach((cmd) => flat.push(cmd));
    });
    return flat;
  }, [groupedCommands]);

  // Handle keyboard navigation
  useEffect(() => {
    if (!open) return;
    const timeout = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(timeout);
  }, [open]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, flatCommands.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = flatCommands[selectedIndex];
        if (selected && !selected.group?.startsWith('__group_')) {
          if (selected.action) selected.action();
          else if (selected.to) window.location.href = selected.to;
          onClose();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, flatCommands, selectedIndex, onClose]);

  // Scroll selected into view
  useEffect(() => {
    const item = itemsRef.current?.querySelector(`[data-index="${selectedIndex}"]`);
    item?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const executeCommand = (cmd: CommandItem) => {
    if (cmd.action) cmd.action();
    else if (cmd.to) window.location.href = cmd.to;
    onClose();
  };

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[var(--z-command-palette)] flex items-start justify-center pt-[10vh] px-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15, ease: 'easeOut' }}
        onClick={onClose}
      >
        <motion.div
          ref={itemsRef}
          className="w-full max-w-2xl bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden"
          initial={{ opacity: 0, scale: 0.96, y: -20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: -20 }}
          transition={{ duration: 0.2, ease: [0.34, 1.56, 0.64, 1] }}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
        >
          {/* Search Input */}
          <div className="p-4 border-b border-[var(--color-border)]">
            <div className="relative">
              <Icon name="search" width="20" height="20" className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted-foreground)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                placeholder="Type a command or search..."
                className="w-full pl-12 pr-4 py-3 text-base bg-[var(--color-muted)] border-[var(--color-border)] rounded-lg text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                autoFocus
              />
              <kbd className="absolute right-4 top-1/2 -translate-y-1/2 px-2 py-1 text-xs bg-[var(--color-muted)] text-[var(--color-muted-foreground)] rounded">⌘K</kbd>
            </div>
          </div>

          {/* Results */}
          <div className="max-h-[50vh] overflow-y-auto">
            {flatCommands.length === 0 ? (
              <div className="p-8 text-center text-[var(--color-muted-foreground)]">
                <Icon name="search" width="32" height="32" className="mx-auto mb-3 opacity-50" />
                <p>No commands found for "{query}"</p>
              </div>
            ) : (
              <div>
                {Object.entries(groupedCommands).map(([group, commands]) => {
                  return (
                    <div key={group}>
                      <div className="px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] bg-[var(--color-muted)] border-b border-[var(--color-border)]">
                        {group}
                      </div>
                      {commands.map((cmd, idx) => {
                        const flatIdx = flatCommands.indexOf(cmd);
                        const isSelected = flatIdx === selectedIndex;
                        return (
                          <button
                            key={cmd.id}
                            type="button"
                            className={cn(
                              'w-full px-4 py-3 flex items-center gap-3 text-left transition-colors',
                              isSelected && 'bg-[var(--color-muted)]'
                            )}
                            onClick={() => executeCommand(cmd)}
                            onMouseEnter={() => setSelectedIndex(flatIdx)}
                            data-index={flatIdx}
                            role="option"
                            aria-selected={isSelected}
                          >
                            <Icon name={cmd.icon || 'chevronRight'} width="18" height="18" className="text-[var(--color-muted-foreground)] flex-shrink-0" />
                            <span className="flex-1 text-sm font-medium text-[var(--color-foreground)]">{cmd.label}</span>
                            {cmd.shortcut && (
                              <kbd className="px-2 py-0.5 text-xs bg-[var(--color-muted)] text-[var(--color-muted-foreground)] rounded">{cmd.shortcut}</kbd>
                            )}
                            {cmd.group && !cmd.to && !cmd.action && (
                              <ChevronRight width="16" height="16" className="text-[var(--color-muted-foreground)] flex-shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Help */}
          <div className="px-4 py-3 border-t border-[var(--color-border)] text-xs text-[var(--color-muted-foreground)]">
            <kbd className="px-1.5 py-0.5 rounded bg-[var(--color-muted)]">↑↓</kbd> Navigate &nbsp;
            <kbd className="px-1.5 py-0.5 rounded bg-[var(--color-muted)]">Enter</kbd> Select &nbsp;
            <kbd className="px-1.5 py-0.5 rounded bg-[var(--color-muted)]">Esc</kbd> Close
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}