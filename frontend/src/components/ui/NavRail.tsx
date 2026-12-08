/* ============================================================================
   Delta Research Terminal — Navigation Rail
   Collapsible sidebar with mobile drawer support
   ============================================================================ */

import React, { forwardRef, useState, useEffect, useRef, useImperativeHandle } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from './Icon';
import { Menu, ChevronLeft, ChevronRight } from 'lucide-react';
import { animateIfAllowed, slideInRight, slideOutRight, fadeInUp } from '../../utils/gsap';

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{
    to: string;
    label: string;
    icon: IconName;
    asset?: 'btc' | 'gold';
    match?: (path: string, search: URLSearchParams) => boolean;
  }>;
}> = [
  {
    title: 'Overview',
    items: [
      { to: '/', label: 'Terminal', icon: 'grid', match: (path: string, search: URLSearchParams) => path === '/' || path === '/dashboard' },
    ],
  },
  {
    title: 'Research',
    items: [
      { to: '/backtesting', label: 'BTC Backtest', icon: 'sliders', asset: 'btc', match: (path: string, search: URLSearchParams) => path === '/backtesting' && search.get('asset') !== 'gold' && search.get('asset') !== 'gold-options' },
      { to: '/backtesting?asset=gold-options', label: 'Gold Backtest', icon: 'sliders', asset: 'gold', match: (path: string, search: URLSearchParams) => path === '/gold' || path === '/gold/backtest' || (path === '/backtesting' && (search.get('asset') === 'gold' || search.get('asset') === 'gold-options')) },
    ],
  },
  {
    title: 'Trading',
    items: [
      { to: '/algo-trade?asset=btc', label: 'BTC Algo', icon: 'zap', asset: 'btc', match: (path: string, search: URLSearchParams) => path === '/algo-trade' && search.get('asset') !== 'gold' },
      { to: '/algo-trade?asset=gold', label: 'Gold Algo', icon: 'play', asset: 'gold', match: (path: string, search: URLSearchParams) => path === '/algo-trade' && search.get('asset') === 'gold' },
      { to: '/portfolio/active', label: 'Positions', icon: 'activity' },
    ],
  },
  {
    title: 'Portfolio',
    items: [
      { to: '/portfolio', label: 'Portfolio', icon: 'portfolio', match: (path: string, search: URLSearchParams) => path === '/portfolio' },
      { to: '/portfolio/history', label: 'History', icon: 'history', match: (path: string, search: URLSearchParams) => path === '/portfolio/history' },
      { to: '/risk', label: 'Risk Center', icon: 'shield', match: (path: string, search: URLSearchParams) => path === '/risk' },
    ],
  },
  {
    title: 'System',
    items: [
      { to: '/profile', label: 'Settings', icon: 'key', match: (path: string, search: URLSearchParams) => path === '/profile' },
      { to: '/system-health', label: 'Health', icon: 'server', match: (path: string, search: URLSearchParams) => path === '/system-health' },
    ],
  },
] as const;

const BOTTOM_NAV: Array<{
  to: string;
  label: string;
  icon: IconName;
  match?: (path: string, search: URLSearchParams) => boolean;
}> = [
  { to: '/', label: 'Home', icon: 'grid', match: (path: string, search: URLSearchParams) => path === '/' || path === '/dashboard' },
  { to: '/backtesting', label: 'Backtest', icon: 'sliders', match: (path: string, search: URLSearchParams) => path === '/backtesting' || path.startsWith('/gold') },
  { to: '/algo-trade', label: 'Trade', icon: 'zap', match: (path: string, search: URLSearchParams) => path === '/algo-trade' },
  { to: '/portfolio', label: 'Portfolio', icon: 'portfolio', match: (path: string, search: URLSearchParams) => path.startsWith('/portfolio') || path === '/risk' },
] as const;

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  asset?: 'btc' | 'gold';
  match?: (path: string, search: URLSearchParams) => boolean;
}

interface NavRailProps {
  collapsed?: boolean;
  onToggle?: (collapsed: boolean) => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  className?: string;
}

export const NavRail = forwardRef<HTMLElement, NavRailProps>(
  (
    {
      collapsed = false,
      onToggle,
      mobileOpen = false,
      onMobileClose,
      className,
    },
    ref
  ) => {
    const railRef = useRef<HTMLElement | null>(null);
    useImperativeHandle(ref, () => railRef.current as HTMLElement);
    const location = useLocation();
    const searchParams = new URLSearchParams(location.search);
    const [isMounted, setIsMounted] = useState(false);

    useEffect(() => {
      setIsMounted(true);
    }, []);

    const navActive = (item: NavItem) =>
      item.match ? item.match(location.pathname, searchParams) : location.pathname === item.to;

    const handleToggle = () => onToggle?.(!collapsed);

    // GSAP animations
    useEffect(() => {
      if (!isMounted) return;
      const rail = railRef.current;
      if (!rail) return;

      animateIfAllowed(() =>
        fadeInUp(rail.querySelectorAll('.nav-group-title, .sidebar-link'), {
          stagger: 0.04,
          delay: collapsed ? 0 : 0.1,
        })
      );
    }, [collapsed, isMounted]);

    const railClasses = cn(
      'fixed left-0 top-0 bottom-0 z-[var(--z-sticky)] bg-[var(--color-card)] border-r border-[var(--color-border)] flex flex-col transition-all duration-300 ease-in-out',
      collapsed ? 'w-16' : 'w-64',
      mobileOpen && 'translate-x-0',
      !mobileOpen && 'translate-x-[-100%] lg:translate-x-0',
      className
    );

    return (
      <aside
        ref={railRef}
        id="workspace-navigation"
        className={railClasses}
        aria-label={collapsed ? 'Navigation (collapsed)' : 'Navigation'}
        role="navigation"
      >
        {/* Brand */}
        <div className="flex items-center justify-between h-14 px-4 border-b border-[var(--color-border)]">
          <Link
            to="/"
            className="flex items-center gap-2"
            aria-label="Delta Research dashboard"
            onClick={onMobileClose}
          >
            <Icon name="brand" width="24" height="24" className="text-[var(--color-accent)] flex-shrink-0" />
            <span className={cn('font-bold text-lg truncate', collapsed && 'opacity-0 w-0')}>
              Delta Research
            </span>
          </Link>
          {!collapsed && mobileOpen && (
            <button
              type="button"
              className="p-1.5 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
              onClick={onMobileClose}
              aria-label="Close navigation"
            >
              <ChevronRight width="20" height="20" />
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto p-3" aria-label="Workspace modules">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              {!collapsed && (
                <div className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">
                  {group.title}
                </div>
              )}
              <div className="space-y-1">
                {group.items.map((item) => {
                  const active = navActive(item);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={cn(
                        'flex items-center gap-3 px-3 py-2.5 rounded-lg',
                        'text-sm font-medium transition-all duration-200',
                        'hover:bg-[var(--color-muted)]',
                        active
                          ? 'bg-[color-mix(in_srgb,var(--color-accent)_15%,transparent)] text-[var(--color-accent)]'
                          : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]',
                        collapsed && 'justify-center px-0'
                      )}
                      data-asset={item.asset ?? ''}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      onClick={onMobileClose}
                    >
                      <Icon name={item.icon} width="20" height="20" className="flex-shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Rail Tools */}
        <div className={cn('p-3 border-t border-[var(--color-border)]', collapsed && 'hidden')}>
          <div className="space-y-2">
            <button
              type="button"
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2 rounded-lg',
                'text-sm font-medium text-[var(--color-muted-foreground)]',
                'hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]',
                'transition-colors'
              )}
              onClick={() => { onMobileClose?.(); }}
            >
              <Icon name="search" width="18" height="18" />
              <span>Command palette</span>
              <kbd className="ml-auto text-xs px-1.5 py-0.5 rounded bg-[var(--color-muted)]">⌘K</kbd>
            </button>
            <button
              type="button"
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2 rounded-lg',
                'text-sm font-medium text-[var(--color-muted-foreground)]',
                'hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]',
                'transition-colors'
              )}
              onClick={() => { onMobileClose?.(); }}
              aria-label="Inspect archive coverage"
              title="Historical Archive Coverage"
            >
              <Icon name="database" width="18" height="18" />
              <span>Archive coverage</span>
            </button>
          </div>
        </div>

        {/* Mobile backdrop */}
        {mobileOpen && (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-40 lg:hidden"
            onClick={onMobileClose}
            aria-hidden="true"
          />
        )}
      </aside>
    );
  }
);

NavRail.displayName = 'NavRail';

/* ============================================================================
   MOBILE NAVIGATION TOGGLE BUTTON
   ============================================================================ */

interface MobileNavToggleProps {
  onClick: () => void;
  open: boolean;
}

export function MobileNavToggle({ onClick, open }: MobileNavToggleProps) {
  return (
    <button
      type="button"
      className="lg:hidden p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"
      onClick={onClick}
      aria-label={open ? 'Close navigation' : 'Open navigation'}
      aria-controls="workspace-navigation"
      aria-expanded={open}
    >
      <Icon name={open ? 'close' : 'menu'} width="24" height="24" />
    </button>
  );
}

/* ============================================================================
   BOTTOM NAVIGATION (Mobile)
   ============================================================================ */

interface BottomNavProps {
  className?: string;
}

export function BottomNav({ className }: BottomNavProps) {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);

  const navActive = (item: (typeof BOTTOM_NAV)[number]) =>
    item.match ? item.match(location.pathname, searchParams) : location.pathname === item.to;

  return (
    <nav
      className={cn(
        'fixed bottom-0 left-0 right-0 z-[var(--z-sticky)] bg-[var(--color-card)] border-t border-[var(--color-border)]',
        'lg:hidden',
        className
      )}
      aria-label="Primary destinations"
    >
      <div className="grid grid-cols-4">
        {BOTTOM_NAV.map((item) => {
          const active = navActive(item);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                'flex flex-col items-center justify-center gap-1 px-2 py-2.5',
                'text-xs font-medium transition-colors',
                active
                  ? 'text-[var(--color-accent)]'
                  : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
              )}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={item.icon} width="24" height="24" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          className="flex flex-col items-center justify-center gap-1 px-2 py-2.5 text-xs font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] transition-colors"
          aria-controls="workspace-navigation"
          aria-expanded={false}
        >
          <Icon name="menu" width="24" height="24" />
          <span>More</span>
        </button>
      </div>
    </nav>
  );
}