/* ============================================================================
   Delta Research Terminal — Trading Mode Control
   Read Only / Close Only / Live / Disconnected
   ============================================================================ */

import React, { useState, useRef, useEffect } from 'react';
import { cn } from '../../utils/cn';
import { motion, AnimatePresence } from 'motion/react';
import { Shield, Lock, Unlock, AlertTriangle, WifiOff } from 'lucide-react';
import { animateIfAllowed, fadeInScale } from '../../utils/gsap';

type TradingMode = 'read_only' | 'close_only' | 'live' | 'disconnected';

interface TradingModeControlProps {
  user?: {
    trading_mode?: TradingMode;
    delta_configured?: boolean;
  };
  isOperator?: boolean;
  onChanged?: () => void;
}

const MODE_CONFIG: Record<TradingMode, { label: string; description: string; icon: React.ReactNode; color: string; bgColor: string; requiresAuth: boolean }> = {
  read_only: {
    label: 'Read Only',
    description: 'No orders of any kind. Protection does not act.',
    icon: <Lock width="16" height="16" />,
    color: 'text-[var(--color-muted-foreground)]',
    bgColor: 'bg-[var(--color-muted)]',
    requiresAuth: false,
  },
  close_only: {
    label: 'Close Only',
    description: 'Reduce-only orders and cancels only. Protection & algo exits work. No new entries.',
    icon: <Shield width="16" height="16" />,
    color: 'text-[var(--color-warning)]',
    bgColor: 'bg-[color-mix(in_srgb,var(--color-warning)_15%,transparent)]',
    requiresAuth: false,
  },
  live: {
    label: 'Live',
    description: 'Everything allowed. Requires Delta key, credential check, and confirmation.',
    icon: <Unlock width="16" height="16" />,
    color: 'text-[var(--color-destructive)]',
    bgColor: 'bg-[color-mix(in_srgb,var(--color-destructive)_15%,transparent)]',
    requiresAuth: true,
  },
  disconnected: {
    label: 'Disconnected',
    description: 'No Delta key saved. Add credentials in Settings.',
    icon: <WifiOff width="16" height="16" />,
    color: 'text-[var(--color-muted-foreground)]',
    bgColor: 'bg-[var(--color-muted)]',
    requiresAuth: false,
  },
};

export function TradingModeControl({ user, isOperator = false, onChanged }: TradingModeControlProps) {
  const [open, setOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState<TradingMode | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const currentMode = user?.trading_mode || 'close_only';
  const config = MODE_CONFIG[currentMode];
  const hasDeltaKey = user?.delta_configured;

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

  const handleModeClick = (mode: TradingMode) => {
    const targetConfig = MODE_CONFIG[mode];
    if (targetConfig.requiresAuth) {
      if (!hasDeltaKey) {
        // Redirect to settings
        window.location.href = '/profile?section=delta';
        return;
      }
      setConfirmMode(mode);
      setConfirmText('');
      setOpen(false);
    } else {
      // For non-auth modes, we'd typically call an API
      // For now, just close
      setOpen(false);
      onChanged?.();
    }
  };

  const handleConfirm = () => {
    if (confirmMode && confirmText === 'ENABLE LIVE TRADING') {
      // Call API to enable live trading
      // For now, just close
      setConfirmMode(null);
      setConfirmText('');
      onChanged?.();
    }
  };

  return (
    <div className="relative" ref={buttonRef}>
      <button
        type="button"
        className={cn(
          'flex items-center gap-2 px-3 py-1.5 rounded-lg border font-semibold text-sm transition-all',
          config.bgColor,
          config.color,
          'hover:opacity-90',
          'focus:outline-none focus:ring-2 focus:ring-[var(--color-ring)] focus:ring-offset-2'
        )}
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Trading mode: ${config.label}`}
        disabled={config.requiresAuth && !hasDeltaKey && currentMode !== 'live'}
      >
        <span className="flex items-center gap-1.5" aria-hidden="true">{config.icon}</span>
        <span>{config.label}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={dropdownRef}
            className="absolute right-0 top-full mt-2 w-72 bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden z-[var(--z-dropdown)]"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            role="menu"
          >
            <div className="p-3 border-b border-[var(--color-border)]">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">Trading Mode</p>
              <p className="text-sm text-[var(--color-muted-foreground)] mt-1">Current: <span className="font-semibold text-[var(--color-foreground)]">{config.label}</span></p>
            </div>
            <nav className="py-1" role="menu">
              {(Object.keys(MODE_CONFIG) as TradingMode[]).map((mode) => {
                const mConfig = MODE_CONFIG[mode];
                const isCurrent = mode === currentMode;
                const disabled = mConfig.requiresAuth && !hasDeltaKey && mode !== 'live';
                return (
                  <button
                    key={mode}
                    type="button"
                    role="menuitem"
                    disabled={disabled || isCurrent}
                    onClick={() => handleModeClick(mode)}
                    className={cn(
                      'w-full px-3 py-2.5 text-sm flex items-center gap-3 transition-colors',
                      'hover:bg-[var(--color-muted)]',
                      'focus:outline-none focus:bg-[var(--color-muted)]',
                      disabled && 'opacity-50 cursor-not-allowed',
                      isCurrent && 'bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-[var(--color-accent)]'
                    )}
                  >
                    <span className="flex-shrink-0" style={{ color: mConfig.color.replace('text-', '') }} aria-hidden="true">{mConfig.icon}</span>
                    <div className="flex-1">
                      <span className="font-medium">{mConfig.label}</span>
                      <span className="text-xs text-[var(--color-muted-foreground)] block">{mConfig.description}</span>
                    </div>
                    {isCurrent && (
                      <span className="text-xs font-semibold text-[var(--color-accent)]">Active</span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-[var(--color-border)] p-3">
              <p className="text-xs text-[var(--color-muted-foreground)]">
                Operator default: <code className="bg-[var(--color-muted)] px-1.5 py-0.5 rounded text-[var(--color-foreground)]">OPERATOR_TRADING_MODE=close_only</code>
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ============================================================================
   EMERGENCY STOP CONTROL
   ============================================================================ */

interface EmergencyStopControlProps {
  connected: boolean;
  onTrigger?: () => void;
}

export function EmergencyStopControl({ connected, onTrigger }: EmergencyStopControlProps) {
  const [armed, setArmed] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const handleClick = () => {
    if (!connected) return;
    if (armed) {
      setConfirming(true);
    } else {
      setArmed(true);
      // Auto-disarm after 5 seconds
      setTimeout(() => setArmed(false), 5000);
    }
  };

  const handleConfirm = () => {
    setConfirming(false);
    setArmed(false);
    onTrigger?.();
    // TODO: Call emergency stop API
    console.log('EMERGENCY STOP TRIGGERED');
  };

  const handleCancel = () => {
    setConfirming(false);
    setArmed(false);
  };

  if (!connected) {
    return (
      <button
        type="button"
        className="p-2 rounded-lg text-[var(--color-muted-foreground)] opacity-50 cursor-not-allowed"
        disabled
        aria-label="Emergency stop (requires Delta connection)"
        title="Connect Delta Exchange to enable emergency stop"
      >
        <AlertTriangle width="20" height="20" />
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        className={cn(
          'p-2 rounded-lg transition-all',
          armed
            ? 'bg-[color-mix(in_srgb,var(--color-destructive)_15%,transparent)] text-[var(--color-destructive)] animate-pulse'
            : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)]',
          confirming && 'bg-[var(--color-destructive)] text-[var(--color-on-destructive)]'
        )}
        onClick={handleClick}
        aria-label={armed ? 'Confirm emergency stop' : 'Arm emergency stop'}
        title={armed ? 'Click again to CONFIRM emergency stop' : 'Click to ARM emergency stop'}
        disabled={confirming}
      >
        <AlertTriangle width={armed || confirming ? 22 : 20} height={armed || confirming ? 22 : 20} />
      </button>

      <AnimatePresence>
        {(armed || confirming) && (
          <motion.div
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-64 bg-[var(--color-card)] border border-[var(--color-destructive)] rounded-xl shadow-xl overflow-hidden z-[var(--z-dropdown)]"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            role="alert"
          >
            <div className="p-3 bg-[color-mix(in_srgb,var(--color-destructive)_10%,transparent)] border-b border-[var(--color-destructive)]">
              <p className="text-sm font-semibold text-[var(--color-destructive)] flex items-center gap-2">
                <AlertTriangle width="16" height="16" /> EMERGENCY STOP
              </p>
              <p className="text-xs text-[var(--color-muted-foreground)] mt-1">
                {armed ? 'Click button again to CONFIRM. Closes ALL positions immediately.' : 'This will close ALL positions immediately. This action cannot be undone.'}
              </p>
            </div>
            <div className="p-3 flex gap-2">
              {armed && (
                <>
                  <button
                    type="button"
                    className="flex-1 px-3 py-2 rounded-lg font-semibold text-sm border-2 border-[var(--color-border)] hover:bg-[var(--color-muted)] transition-colors"
                    onClick={handleCancel}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="flex-1 px-3 py-2 rounded-lg font-semibold text-sm bg-[var(--color-destructive)] text-[var(--color-on-destructive)] hover:opacity-90 transition-colors"
                    onClick={handleConfirm}
                  >
                    CONFIRM STOP
                  </button>
                </>
              )}
              {confirming && (
                <div className="flex items-center justify-center gap-2 text-[var(--color-destructive)]">
                  <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" fill="none" strokeDasharray="30 70" strokeLinecap="round" /></svg>
                  <span className="font-semibold">Executing emergency stop...</span>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ============================================================================
   BALANCE VISIBILITY (Global Hook)
   ============================================================================ */

import { createContext, useContext, useState, useEffect, useCallback } from 'react';

interface BalanceVisibilityContextValue {
  hideBalances: boolean;
  toggleBalances: () => void;
  setBalancesHidden: (hidden: boolean) => void;
}

const BalanceVisibilityContext = createContext<BalanceVisibilityContextValue | null>(null);

export function BalanceVisibilityProvider({ children }: { children: React.ReactNode }) {
  const [hideBalances, setHideBalances] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('delta-hide-balances') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('delta-hide-balances', hideBalances.toString());
  }, [hideBalances]);

  const toggleBalances = useCallback(() => setHideBalances((h) => !h), []);
  const setBalancesHidden = useCallback((hidden: boolean) => setHideBalances(hidden), []);

  return (
    <BalanceVisibilityContext.Provider value={{ hideBalances, toggleBalances, setBalancesHidden }}>
      {children}
    </BalanceVisibilityContext.Provider>
  );
}

export function useBalanceVisibility(): [boolean, () => void] {
  const context = useContext(BalanceVisibilityContext);
  if (!context) {
    throw new Error('useBalanceVisibility must be used within a BalanceVisibilityProvider');
  }
  return [context.hideBalances, context.toggleBalances];
}