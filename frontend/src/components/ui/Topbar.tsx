/* ============================================================================
   Delta Research Terminal — Topbar
   ============================================================================ */

import React, { forwardRef, useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from './Icon';
import { ThemeSwitch } from './ThemeSwitch';
import { TradingModeControl } from './TradingModeControl';
import EmergencyStopControl from './EmergencyStopControl';
import { MarketTicker } from './MarketTicker';
import { IconButton } from './Button';
import { Search, Bell, ChevronDown, X, Menu, Eye, EyeOff, Database, RefreshCw } from 'lucide-react';
import { animateIfAllowed, fadeInScale } from '../../utils/gsap';
import { useTheme } from '../../context/ThemeContext';

interface TopbarProps {
  user?: {
    name?: string;
    email?: string;
    avatar_url?: string;
    delta_configured?: boolean;
    delta_key_hint?: string;
    balance_protection_enabled?: boolean;
    balance_protection_trailing_enabled?: boolean;
    balance_protection_breakeven_enabled?: boolean;
    balance_protection_peak_pnl_usd?: number;
    balance_protection_locked_floor_usd?: number;
    balance_protection_trail_activation_usd?: number;
    balance_protection_breakeven_profit_usd?: number;
    balance_protection_max_loss_usd?: number;
    balance_protection_breakeven_unit?: string;
    balance_protection_breakeven_activation_usd?: number;
    balance_protection_trail_activate_unit?: string;
    balance_protection_last_triggered_at?: string;
    balance_protection_last_reason?: string;
    trading_mode?: 'read_only' | 'close_only' | 'live' | 'disconnected';
  };
  isOperator?: boolean;
  onOpenProfileModal?: (section: string) => void;
  onOpenAiSettings?: () => void;
  onSignOut?: () => void;
  onToggleSidebar?: (collapsed?: boolean) => void;
  sidebarCollapsed?: boolean;
  mobileNavOpen?: boolean;
  onMobileNavToggle?: () => void;
  showCoverage?: boolean;
  onShowCoverage?: () => void;
  paletteOpen?: boolean;
  onPaletteToggle?: () => void;
  notifOpen?: boolean;
  onNotifToggle?: (open: boolean) => void;
  profileMenuOpen?: boolean;
  onProfileMenuToggle?: (open: boolean) => void;
  hideBalances?: boolean;
  onToggleBalances?: () => void;
  className?: string;
}

export const Topbar = forwardRef<HTMLElement, TopbarProps>(
  (
    {
      user,
      isOperator = false,
      onOpenProfileModal,
      onOpenAiSettings,
      onSignOut,
      onToggleSidebar,
      sidebarCollapsed = false,
      mobileNavOpen = false,
      onMobileNavToggle,
      showCoverage = false,
      onShowCoverage,
      paletteOpen = false,
      onPaletteToggle,
      notifOpen = false,
      onNotifToggle,
      profileMenuOpen = false,
      onProfileMenuToggle,
      hideBalances = false,
      onToggleBalances,
      className,
    },
    ref
  ) => {
    const location = useLocation();
    const { theme, toggleTheme } = useTheme();
    const [mounted, setMounted] = useState(false);
    const notifRef = useRef<HTMLDivElement>(null);
    const profileMenuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      setMounted(true);
    }, []);

    // Notifications
    const notifications = mounted && user ? [
      ...(user.balance_protection_locked_floor_usd != null ? [{
        id: 'prot-floor-lock',
        title:
          (user.balance_protection_peak_pnl_usd ?? 0) >= Number(user.balance_protection_trail_activation_usd || 20) &&
          user.balance_protection_trailing_enabled
            ? 'Trailing SL Active'
            : 'Breakeven Floor Locked',
        detail: `Peak +$${(user.balance_protection_peak_pnl_usd ?? 0).toFixed(2)} · Locked Floor +$${user.balance_protection_locked_floor_usd.toFixed(2)}`,
        time: 'Live lock',
      }] : []),
      ...(user.balance_protection_last_triggered_at ? [{
        id: 'prot-trigger',
        title: 'Portfolio Protection Triggered',
        detail: user.balance_protection_last_reason || 'Protection triggered. Review positions and fills for the outcome.',
        time: new Date(user.balance_protection_last_triggered_at).toLocaleString(),
      }] : []),
      {
        id: 'prot-status',
        title:
          user?.balance_protection_enabled ||
          user?.balance_protection_breakeven_enabled ||
          user?.balance_protection_trailing_enabled
            ? 'Portfolio Protection Configured'
            : 'Portfolio Protection Off',
        detail:
          user?.balance_protection_enabled ||
          user?.balance_protection_breakeven_enabled ||
          user?.balance_protection_trailing_enabled
            ? [
                user?.balance_protection_enabled ? `Max loss -$${user.balance_protection_max_loss_usd || '50'}` : null,
                user?.balance_protection_breakeven_enabled
                  ? `BE ${
                      user?.balance_protection_breakeven_unit === 'percent'
                        ? `${user.balance_protection_breakeven_activation_usd || '10'}% of TP`
                        : `+$${user.balance_protection_breakeven_activation_usd || '10'}`
                    }`
                  : null,
                user?.balance_protection_trailing_enabled
                  ? `Trail ${
                      user?.balance_protection_trail_activate_unit === 'percent'
                        ? `${user.balance_protection_trail_activation_usd || '20'}% of TP`
                        : `+$${user.balance_protection_trail_activation_usd || '20'}`
                    }`
                  : null,
              ].filter(Boolean).join(' · ')
            : 'Configure hard loss, breakeven & trailing SL in Settings.',
        time: 'Account settings',
      },
      {
        id: 'delta-conn',
        title: user?.delta_configured ? 'Delta Credentials Saved' : 'Delta Exchange Not Connected',
        detail: user?.delta_configured
          ? `Key ${user.delta_key_hint ?? 'saved'} · Check the dashboard for the latest sync result.`
          : 'Add your Delta Exchange India API key in Settings.',
        time: 'Exchange',
      },
    ] : [];

    // Close dropdowns on outside click
    useEffect(() => {
      function handleClickOutside(event: MouseEvent) {
        const target = event.target as Element;
        if (target.closest?.('.cselect-portal')) return;
        if (notifRef.current && !notifRef.current.contains(target)) onNotifToggle?.(false);
        if (profileMenuRef.current && !profileMenuRef.current.contains(target)) onProfileMenuToggle?.(false);
      }
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [onNotifToggle, onProfileMenuToggle]);

    // Keyboard shortcuts
    useEffect(() => {
      function onGlobalKey(e: KeyboardEvent) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          onPaletteToggle?.();
        }
      }
      window.addEventListener('keydown', onGlobalKey);
      return () => window.removeEventListener('keydown', onGlobalKey);
    }, [onPaletteToggle]);

    const handleSignOut = async () => {
      try {
        await onSignOut?.();
      } catch {
        // clear local token regardless
      }
    };

    return (
      <header
        ref={ref}
        className={cn(
          'topbar terminal-topbar',
          'sticky top-0 z-[var(--z-sticky)]',
          'bg-[var(--color-card)] border-b border-[var(--color-border)]',
          className
        )}
      >
        {/* Brand Cluster */}
        <div className="terminal-brand-cluster flex items-center gap-3">
          <button
            type="button"
            className="lg:hidden p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
            onClick={() => onMobileNavToggle?.()}
            aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'}
            aria-controls="workspace-navigation"
            aria-expanded={mobileNavOpen}
          >
            <Icon name={mobileNavOpen ? 'close' : 'menu'} width="20" height="20" />
          </button>
          <Link to="/" className="terminal-logo flex items-center gap-2 text-decoration-none" aria-label="Delta Research Terminal" onClick={() => { onMobileNavToggle?.(); }}>
            <span className="terminal-logo-mark" aria-hidden="true">
              <Icon name="brand" width="20" height="20" className="text-[var(--color-accent)]" />
            </span>
            <span className="terminal-logo-text hidden sm:flex flex-col">
              <strong className="text-[var(--color-foreground)]">Delta Research</strong>
              <small className="text-[var(--color-muted-foreground)]">Options &amp; Gold Desk</small>
            </span>
          </Link>
          <MarketTicker />
        </div>

        {/* Topbar End */}
        <div className="topbar-end flex items-center gap-3">
          {/* Desktop-only actions */}
          <div className="hidden lg:flex items-center gap-2">
            <button
              type="button"
              className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
              onClick={() => onPaletteToggle?.()}
              aria-label="Quick jump or search features"
              title="Quick jump (⌘K)"
            >
              <Icon name="search" width="18" height="18" />
            </button>
            <button
              type="button"
              className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
              onClick={() => onShowCoverage?.()}
              aria-label="Inspect archive coverage"
              title="Historical Archive Coverage"
            >
              <Icon name="database" width="18" height="18" />
            </button>
          </div>

          {/* Balance Visibility Toggle */}
          <button
            type="button"
            className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
            aria-pressed={hideBalances}
            aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
            title={hideBalances ? 'Show balances' : 'Hide balances'}
            onClick={onToggleBalances}
          >
            <Icon name={hideBalances ? 'eyeOff' : 'eye'} width="18" height="18" />
          </button>

          {/* Trading Mode Control */}
          <TradingModeControl
            user={user}
            isOperator={isOperator}
            onChanged={() => {}}
          />

          {/* Emergency Stop */}
          <EmergencyStopControl connected={user?.delta_configured ?? false} />

          {/* Notifications */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors relative"
              onClick={() => { onNotifToggle?.(!notifOpen); return; }}
              aria-label="Notifications"
              title="Notifications &amp; Protection Alerts"
            >
              <Icon name="bell" width="20" height="20" />
              {user?.balance_protection_last_triggered_at && (
                <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-[var(--color-destructive)] text-[var(--color-on-destructive)] text-[10px] font-bold rounded-full flex items-center justify-center">
                  1
                </span>
              )}
            </button>
            <AnimatePresence>
              {notifOpen && mounted && (
                <motion.div
                  className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden z-[var(--z-dropdown)]"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  role="region"
                  aria-label="Notifications"
                >
                  <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)]">
                    <strong className="text-sm text-[var(--color-foreground)]">Alerts &amp; Protection Status</strong>
                    <button
                      type="button"
                      className="p-1.5 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
                      onClick={() => onNotifToggle?.(false)}
                      aria-label="Close notifications"
                    >
                      <X width="16" height="16" />
                    </button>
                  </div>
                  <div className="max-h-96 overflow-y-auto">
                    {notifications.map((n) => (
                      <div key={n.id} className="px-4 py-3 border-b border-[var(--color-border)] last:border-0">
                        <div className="flex justify-between gap-2 mb-1">
                          <strong className="text-sm text-[var(--color-foreground)]">{n.title}</strong>
                          <span className="text-xs text-[var(--color-muted-foreground)] whitespace-nowrap">{n.time}</span>
                        </div>
                        <span className={cn('text-sm', hideBalances && n.id.startsWith('prot-') ? 'text-[var(--color-muted-foreground)]' : 'text-[var(--color-muted-foreground)]')}>
                          {hideBalances && n.id.startsWith('prot-') ? 'Protection details hidden' : n.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Theme Switch (Desktop) */}
          <div className="hidden lg:block">
            <ThemeSwitch />
          </div>

          {/* Profile Menu */}
          <div className="relative" ref={profileMenuRef}>
            <button
              type="button"
              className="profile-trigger flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--color-muted)] transition-colors"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-label="Account and API key settings"
              onClick={() => onProfileMenuToggle?.(!profileMenuOpen)}
            >
              {user?.avatar_url ? (
                <img src={user.avatar_url} alt="" className="w-8 h-8 rounded-full" />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[var(--color-muted)] flex items-center justify-center text-[var(--color-muted-foreground)] font-medium text-sm">
                  {(user?.name || (isOperator ? 'OP' : 'U')).slice(0, 2).toUpperCase()}
                </div>
              )}
              <span className="hidden sm:block text-sm font-medium text-[var(--color-foreground)] truncate max-w-[160px]">
                {user?.name || (isOperator ? 'Operator' : 'Account')}
              </span>
              <ChevronDown width="16" height="16" className={cn('text-[var(--color-muted-foreground)] transition-transform', profileMenuOpen && 'rotate-180')} />
            </button>
            <AnimatePresence>
              {profileMenuOpen && (
                <motion.div
                  className="absolute right-0 top-full mt-2 w-56 bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden z-[var(--z-dropdown)]"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  role="menu"
                >
                  <div className="px-4 py-3 border-b border-[var(--color-border)]">
                    <strong className="text-sm text-[var(--color-foreground)] block">{user?.name || 'Workspace Account'}</strong>
                    <span className="text-xs text-[var(--color-muted-foreground)] block truncate">{user?.email || (isOperator ? 'Operator Token' : 'Signed in')}</span>
                  </div>
                  <nav className="py-2">
                    {[
                      ['/profile', 'Workspace settings', 'user'],
                      ['/profile?section=delta', 'Exchange connection', 'key'],
                      ['/profile?section=security', 'Account security', 'lock'],
                    ].map(([to, label, icon]) => (
                      <Link
                        key={to}
                        to={to}
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
                        onClick={(e) => { e.preventDefault(); onProfileMenuToggle?.(false); }}
                      >
                        <Icon name={icon as IconName} width="18" height="18" />
                        {label}
                      </Link>
                    ))}
                  </nav>
                  <div className="border-t border-[var(--color-border)] py-2">
                    <button
                      type="button"
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-[var(--color-destructive)] hover:bg-[color-mix(in_srgb,var(--color-destructive)_10%,transparent)] transition-colors"
                      onClick={() => { onProfileMenuToggle?.(false); handleSignOut(); }}
                    >
                      <Icon name="logout" width="18" height="18" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>
    );
  }
);

Topbar.displayName = 'Topbar';