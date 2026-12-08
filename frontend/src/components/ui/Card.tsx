/* ============================================================================
   Delta Research Terminal — Card Components
   ============================================================================ */

import React, { forwardRef } from 'react';
import { cn, cardVariants } from '../../utils/cn';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'compact' | 'chart' | 'interactive' | 'kpi';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ variant = 'default', padding = 'md', className, children, ...props }, ref) => {
    const baseClasses = cardVariants({ variant });
    const paddingClasses = {
      none: '',
      sm: 'p-3',
      md: 'p-5',
      lg: 'p-6',
    };

    return (
      <div
        ref={ref}
        className={cn(baseClasses, paddingClasses[padding], className)}
        {...props}
      >
        {children}
      </div>
    );
  }
);

Card.displayName = 'Card';

/* ============================================================================
   CARD HEADER / BODY / FOOTER
   ============================================================================ */

export const CardHeader = forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('mb-4', className)} {...props} />
  )
);

CardHeader.displayName = 'CardHeader';

export const CardTitle = forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h3
      ref={ref}
      className={cn('text-lg font-semibold text-[var(--color-foreground)]', className)}
      {...props}
    />
  )
);

CardTitle.displayName = 'CardTitle';

export const CardDescription = forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <p ref={ref} className={cn('text-sm text-[var(--color-muted-foreground)] mt-1', className)} {...props} />
  )
);

CardDescription.displayName = 'CardDescription';

export const CardContent = forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('', className)} {...props} />
  )
);

CardContent.displayName = 'CardContent';

export const CardFooter = forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('flex items-center justify-end gap-3 mt-4 pt-4 border-t border-[var(--color-border)]', className)}
      {...props}
    />
  )
);

CardFooter.displayName = 'CardFooter';

/* ============================================================================
   KPI CARD
   ============================================================================ */

interface KPICardProps {
  label: string;
  value: string | number;
  sub?: string;
  trend?: { value: string; direction: 'up' | 'down' | 'neutral' };
  prefix?: string;
  suffix?: string;
  variant?: 'default' | 'positive' | 'negative' | 'warning';
  loading?: boolean;
  onClick?: () => void;
}

export function KPICard({
  label,
  value,
  sub,
  trend,
  prefix = '',
  suffix = '',
  variant = 'default',
  loading = false,
  onClick,
}: KPICardProps) {
  const variantClasses = {
    default: '',
    positive: 'text-[var(--color-pnl-positive)]',
    negative: 'text-[var(--color-pnl-negative)]',
    warning: 'text-[var(--color-warning)]',
  };

  return (
    <Card variant="kpi" onClick={onClick} className={cn(onClick && 'cursor-pointer')}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] truncate">
            {label}
          </p>
          <div className="flex items-baseline gap-1 mt-0.5">
            <span
              className={cn(
                'font-heading font-bold tabular-nums',
                variantClasses[variant],
                loading && 'animate-pulse'
              )}
            >
              {prefix}{loading ? '—' : value}{suffix}
            </span>
            {trend && (
              <span
                className={cn(
                  'text-xs font-semibold flex items-center gap-0.5',
                  trend.direction === 'up' && 'text-[var(--color-pnl-positive)]',
                  trend.direction === 'down' && 'text-[var(--color-pnl-negative)]',
                  trend.direction === 'neutral' && 'text-[var(--color-muted-foreground)]'
                )}
              >
                {trend.direction === 'up' && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="18 15 12 9 6 15"></polyline>
                  </svg>
                )}
                {trend.direction === 'down' && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9"></polyline>
                  </svg>
                )}
                {trend.value}
              </span>
            )}
          </div>
        </div>
        {sub && <p className="text-xs text-[var(--color-muted-foreground)] mt-1 truncate">{sub}</p>}
      </div>
    </Card>
  );
}

/* ============================================================================
   STAT CARD (for dashboard grids)
   ============================================================================ */

interface StatCardProps {
  title: string;
  value: string | number;
  change?: string;
  changeType?: 'positive' | 'negative' | 'neutral';
  icon?: React.ReactNode;
  iconColor?: string;
  loading?: boolean;
}

export function StatCard({ title, value, change, changeType = 'neutral', icon, iconColor, loading = false }: StatCardProps) {
  const changeColor = {
    positive: 'text-[var(--color-pnl-positive)]',
    negative: 'text-[var(--color-pnl-negative)]',
    neutral: 'text-[var(--color-muted-foreground)]',
  };

  return (
    <Card variant="interactive">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">
            {title}
          </p>
          <p className={cn('font-heading font-bold text-2xl mt-2 tabular-nums', loading && 'animate-pulse')}>
            {loading ? '—' : value}
          </p>
          {change && (
            <p className={cn('text-xs font-semibold mt-1 flex items-center gap-1', changeColor[changeType])}>
              {changeType === 'positive' && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="18 15 12 9 6 15"></polyline></svg>}
              {changeType === 'negative' && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>}
              {change}
            </p>
          )}
        </div>
        {icon && (
          <div className="p-3 rounded-lg" style={{ background: `color-mix(in srgb, ${iconColor || 'var(--color-accent)'} 15%, transparent)` }}>
            {icon}
          </div>
        )}
      </div>
    </Card>
  );
}