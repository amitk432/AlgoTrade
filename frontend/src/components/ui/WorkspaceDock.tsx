/* ============================================================================
   Delta Research Terminal — Workspace Dock
   Primary navigation tabs
   ============================================================================ */

import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from './Icon';

const NAV: Array<{
  to: string;
  label: string;
  icon: IconName;
  asset?: 'btc' | 'gold';
  match?: (path: string, search: URLSearchParams) => boolean;
}> = [
  { to: '/', label: 'Terminal', icon: 'grid', match: (path: string, search: URLSearchParams) => path === '/' || path === '/dashboard' },
  { to: '/backtesting', label: 'BTC Backtest', icon: 'sliders', asset: 'btc', match: (path: string, search: URLSearchParams) => path === '/backtesting' && search.get('asset') !== 'gold' && search.get('asset') !== 'gold-options' },
  { to: '/backtesting?asset=gold-options', label: 'Gold Backtest', icon: 'sliders', asset: 'gold', match: (path: string, search: URLSearchParams) => path === '/gold' || path === '/gold/backtest' || (path === '/backtesting' && (search.get('asset') === 'gold' || search.get('asset') === 'gold-options')) },
  { to: '/algo-trade?asset=btc', label: 'BTC Algo', icon: 'zap', asset: 'btc', match: (path: string, search: URLSearchParams) => path === '/algo-trade' && search.get('asset') !== 'gold' },
  { to: '/algo-trade?asset=gold', label: 'Gold Algo', icon: 'play', asset: 'gold', match: (path: string, search: URLSearchParams) => path === '/algo-trade' && search.get('asset') === 'gold' },
  { to: '/portfolio/active', label: 'Positions', icon: 'activity', match: (path: string, search: URLSearchParams) => path === '/portfolio/active' },
  { to: '/portfolio', label: 'Portfolio', icon: 'portfolio', match: (path: string, search: URLSearchParams) => path === '/portfolio' },
  { to: '/portfolio/history', label: 'History', icon: 'history', match: (path: string, search: URLSearchParams) => path === '/portfolio/history' },
  { to: '/risk', label: 'Risk Center', icon: 'shield', match: (path: string, search: URLSearchParams) => path === '/risk' },
  { to: '/profile', label: 'Settings', icon: 'key', match: (path: string, search: URLSearchParams) => path === '/profile' },
  { to: '/system-health', label: 'Health', icon: 'server', match: (path: string, search: URLSearchParams) => path === '/system-health' },
];

export function WorkspaceDock() {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);

  const navActive = (item: typeof NAV[0]) =>
    item.match ? item.match(location.pathname, searchParams) : location.pathname === item.to;

  return (
    <nav className="workspace-dock bg-[var(--color-card)] border-b border-[var(--color-border)]" aria-label="Trading workspace modules">
      <div className="workspace-dock-inner max-w-[1400px] mx-auto px-4">
        {NAV.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={cn(
              'dock-tab flex items-center gap-2 px-3 py-2',
              'text-sm font-medium transition-all duration-200',
              'hover:bg-[var(--color-muted)]',
              navActive(item)
                ? 'bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-[var(--color-accent)]'
                : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
            )}
            data-asset={item.asset}
            aria-current={navActive(item) ? 'page' : undefined}
          >
            <Icon name={item.icon} width="18" height="18" />
            <span>{item.label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}

/* ============================================================================
   MOBILE NAVIGATION (Bottom Nav)
   ============================================================================ */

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

export function BottomNav() {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);

  const navActive = (item: typeof BOTTOM_NAV[0]) =>
    item.match ? item.match(location.pathname, searchParams) : location.pathname === item.to;

  return (
    <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-[var(--z-sticky)] bg-[var(--color-card)] border-t border-[var(--color-border)]" aria-label="Primary destinations">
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