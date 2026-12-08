/* ============================================================================
   Delta Research Terminal — Theme Switch
   Light / Dark / System
   ============================================================================ */

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../utils/cn';
import { Sun, Moon, Monitor } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

export function ThemeSwitch() {
  const { theme, resolvedTheme, setTheme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
      if (buttonRef.current && !buttonRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const themes = [
    { value: 'light' as const, label: 'Light', icon: Sun, description: 'Always light mode' },
    { value: 'dark' as const, label: 'Dark', icon: Moon, description: 'Always dark mode' },
    { value: 'system' as const, label: 'System', icon: Monitor, description: 'Match system preference' },
  ];

  return (
    <div className="relative" ref={buttonRef}>
      <button
        type="button"
        className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
        onClick={() => setOpen(!open)}
        aria-label={`Theme: ${theme}. Click to change.`}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {resolvedTheme === 'dark' ? <Moon width="20" height="20" /> : <Sun width="20" height="20" />}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={dropdownRef}
            className="absolute right-0 top-full mt-2 w-40 bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden z-[var(--z-dropdown)]"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            role="menu"
          >
            <nav className="py-1" role="menu">
              {themes.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  role="menuitem"
                  onClick={() => { setTheme(t.value); setOpen(false); }}
                  className={cn(
                    'w-full px-3 py-2.5 text-sm flex items-center gap-3 transition-colors',
                    'hover:bg-[var(--color-muted)]',
                    'focus:outline-none focus:bg-[var(--color-muted)]',
                    theme === t.value && 'bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-[var(--color-accent)]'
                  )}
                >
                  <t.icon width="18" height="18" className="flex-shrink-0" aria-hidden="true" />
                  <span className="font-medium">{t.label}</span>
                  {theme === t.value && (
                    <span className="ml-auto text-xs font-semibold text-[var(--color-accent)]">Active</span>
                  )}
                </button>
              ))}
            </nav>
            <div className="border-t border-[var(--color-border)] p-2">
              <button
                type="button"
                className="w-full px-3 py-2 text-sm flex items-center gap-3 text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] rounded-lg transition-colors"
                onClick={() => { toggleTheme(); setOpen(false); }}
              >
                <Monitor width="18" height="18" />
                <span>Toggle theme</span>
                <kbd className="ml-auto px-2 py-0.5 text-xs bg-[var(--color-muted)] text-[var(--color-muted-foreground)] rounded">⌘⇧T</kbd>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* Need to add useRef import */
import { useRef } from 'react';