/* ============================================================================
   Delta Research Terminal — Badge, Avatar, Toggle, Dropdown, Tabs, Skeleton, Progress, Spinner
   ============================================================================ */

import React, { forwardRef, useId, useRef, useEffect, useState } from 'react';
import { cn } from '../../utils/cn';
import { motion, AnimatePresence } from 'motion/react';
import { X, ChevronDown, ChevronRight } from 'lucide-react';
import { animateIfAllowed, fadeInScale, slideInRight, slideOutRight } from '../../utils/gsap';

/* ============================================================================
   BADGE
   ============================================================================ */

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'success' | 'warning' | 'error' | 'info' | 'neutral';
  size?: 'sm' | 'md' | 'lg';
  pulse?: boolean;
  dot?: boolean;
  dotColor?: string;
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  (
    {
      variant = 'neutral',
      size = 'md',
      pulse = false,
      dot = false,
      dotColor,
      className,
      children,
      ...props
    },
    ref
  ) => {
    const variantClasses = {
      success: 'bg-[color-mix(in_srgb,var(--color-pnl-positive)_15%,transparent)] text-[var(--color-pnl-positive)] border-[color-mix(in_srgb,var(--color-pnl-positive)_30%,transparent)]',
      warning: 'bg-[color-mix(in_srgb,var(--color-warning)_15%,transparent)] text-[var(--color-warning)] border-[color-mix(in_srgb,var(--color-warning)_30%,transparent)]',
      error: 'bg-[color-mix(in_srgb,var(--color-destructive)_15%,transparent)] text-[var(--color-destructive)] border-[color-mix(in_srgb,var(--color-destructive)_30%,transparent)]',
      info: 'bg-[color-mix(in_srgb,var(--color-delta)_15%,transparent)] text-[var(--color-delta)] border-[color-mix(in_srgb,var(--color-delta)_30%,transparent)]',
      neutral: 'bg-[var(--color-muted)] text-[var(--color-muted-foreground)] border-[var(--color-border)]',
    };

    const sizeClasses = {
      sm: 'px-2 py-0.5 text-xs',
      md: 'px-2.5 py-1 text-xs',
      lg: 'px-3 py-1.5 text-sm',
    };

    return (
      <span
        ref={ref}
        className={cn(
          'inline-flex items-center gap-1.5',
          'font-semibold',
          'uppercase',
          'tracking-wider',
          'rounded-full',
          'border',
          variantClasses[variant],
          sizeClasses[size],
          className
        )}
        {...props}
      >
        {dot && (
          <span
            className={cn(
              'w-1.5 h-1.5 rounded-full',
              pulse && 'animate-pulse'
            )}
            style={{ backgroundColor: dotColor || 'currentColor' }}
          />
        )}
        {children}
      </span>
    );
  }
);

Badge.displayName = 'Badge';

/* ============================================================================
   STATUS BADGE (with icon)
   ============================================================================ */

interface StatusBadgeProps {
  status: 'armed' | 'triggered' | 'monitoring' | 'waiting' | 'error' | 'connected' | 'disconnected' | 'warning';
  label?: string;
  size?: 'sm' | 'md';
}

export function StatusBadge({ status, label, size = 'md' }: StatusBadgeProps) {
  const statusConfig = {
    armed: { variant: 'success' as const, icon: '🛡️', label: label || 'Armed' },
    triggered: { variant: 'error' as const, icon: '🚨', label: label || 'Triggered' },
    monitoring: { variant: 'info' as const, icon: '📊', label: label || 'Monitoring' },
    waiting: { variant: 'neutral' as const, icon: '⏳', label: label || 'Waiting' },
    error: { variant: 'error' as const, icon: '❌', label: label || 'Error' },
    connected: { variant: 'success' as const, icon: '🟢', label: label || 'Connected' },
    disconnected: { variant: 'neutral' as const, icon: '🔴', label: label || 'Disconnected' },
    warning: { variant: 'warning' as const, icon: '⚠️', label: label || 'Warning' },
  };

  const config = statusConfig[status];

  return (
    <Badge variant={config.variant} size={size}>
      <span aria-hidden="true">{config.icon}</span>
      {config.label}
    </Badge>
  );
}

/* ============================================================================
   AVATAR
   ============================================================================ */

interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  src?: string;
  alt?: string;
  name?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  status?: 'online' | 'offline' | 'busy' | 'away';
}

export const Avatar = forwardRef<HTMLDivElement, AvatarProps>(
  (
    {
      src,
      alt,
      name,
      size = 'md',
      status,
      className,
      ...props
    },
    ref
  ) => {
    const sizeClasses = {
      sm: 'w-8 h-8 text-xs',
      md: 'w-10 h-10 text-sm',
      lg: 'w-12 h-12 text-base',
      xl: 'w-16 h-16 text-lg',
    };

    const statusSize = {
      sm: 'w-2 h-2',
      md: 'w-2.5 h-2.5',
      lg: 'w-3 h-3',
      xl: 'w-4 h-4',
    };

    const statusColors = {
      online: 'bg-[var(--color-pnl-positive)]',
      offline: 'bg-[var(--color-muted-foreground)]',
      busy: 'bg-[var(--color-destructive)]',
      away: 'bg-[var(--color-warning)]',
    };

    const initials = name
      ? name
          .split(' ')
          .map((n) => n[0])
          .join('')
          .toUpperCase()
          .slice(0, 2)
      : '?';

    return (
      <div
        ref={ref}
        className={cn('relative inline-flex shrink-0', className)}
        {...props}
      >
        {src ? (
          <img
            src={src}
            alt={alt || name || 'Avatar'}
            className={cn('rounded-full object-cover', sizeClasses[size])}
          />
        ) : (
          <div
            className={cn(
              'rounded-full bg-[var(--color-muted)] flex items-center justify-center font-semibold text-[var(--color-muted-foreground)]',
              sizeClasses[size]
            )}
            aria-label={name || 'User avatar'}
          >
            {initials}
          </div>
        )}
        {status && (
          <span
            className={cn(
              'absolute bottom-0 right-0 rounded-full border-2 border-[var(--color-background)]',
              statusSize[size],
              statusColors[status]
            )}
            aria-label={status}
          />
        )}
      </div>
    );
  }
);

Avatar.displayName = 'Avatar';

/* ============================================================================
   TOGGLE SWITCH
   ============================================================================ */

interface ToggleProps {
  label?: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  checked?: boolean;
  defaultChecked?: boolean;
  id?: string;
  className?: string;
}

export const Toggle = forwardRef<HTMLInputElement, ToggleProps>(
  (
    {
      label,
      description,
      size = 'md',
      disabled = false,
      className,
      id: providedId,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;

    const sizeClasses = {
      sm: { track: 'w-8 h-5', thumb: 'w-4 h-4', translate: 'translate-x-4' },
      md: { track: 'w-11 h-6', thumb: 'w-5 h-5', translate: 'translate-x-5' },
      lg: { track: 'w-14 h-7', thumb: 'w-6 h-6', translate: 'translate-x-7' },
    };

    const sizes = sizeClasses[size];

    return (
      <label className={cn('inline-flex items-center gap-3 cursor-pointer', className)}>
        <div className="relative">
          <input
            ref={ref}
            type="checkbox"
            id={id}
            className="peer h-0 w-0 absolute opacity-0"
            disabled={disabled}
            {...props}
          />
          <div
            className={cn(
              'relative inline-flex items-center rounded-full transition-colors duration-200',
              sizes.track,
              'bg-[var(--color-toggle-off)]',
              'peer-checked:bg-[var(--color-toggle-on)]',
              'peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-ring)] peer-focus-visible:ring-offset-2',
              disabled && 'opacity-50 cursor-not-allowed'
            )}
            aria-hidden="true"
          >
            <span
              className={cn(
                'absolute top-0.5 left-0.5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-back',
                sizes.thumb,
                'peer-checked:' + sizes.translate
              )}
            />
          </div>
        </div>
        <div className="text-sm">
          {label && <span className="font-medium text-[var(--color-foreground)]">{label}</span>}
          {description && <span className="text-[var(--color-muted-foreground)]">{description}</span>}
        </div>
      </label>
    );
  }
);

Toggle.displayName = 'Toggle';

/* ============================================================================
   DROPDOWN MENU
   ============================================================================ */

interface DropdownItem {
  label: string;
  onClick?: () => void;
  icon?: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
  divider?: boolean;
  subLabel?: string;
}

interface DropdownMenuProps {
  trigger: React.ReactElement;
  items: DropdownItem[];
  align?: 'left' | 'right';
  offset?: number;
}

export function DropdownMenu({ trigger, items, align = 'right', offset = 8 }: DropdownMenuProps) {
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

  const alignClass = align === 'right' ? 'right-0' : 'left-0';

  return (
    <div className="relative inline-block" data-dropdown>
      <div ref={buttonRef}>{trigger}</div>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={dropdownRef}
            className={cn(
              'absolute z-[var(--z-dropdown)] mt-1.5 min-w-[180px] rounded-lg border-[var(--color-border)] bg-[var(--color-card)] shadow-xl overflow-hidden',
              alignClass
            )}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            role="menu"
          >
            {items.map((item, index) => (
              <React.Fragment key={index}>
                {item.divider && index > 0 && (
                  <div className="h-px bg-[var(--color-border)] mx-2 my-1" role="separator" />
                )}
                {!item.divider && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={() => {
                      item.onClick?.();
                      setOpen(false);
                    }}
                    className={cn(
                      'w-full px-3 py-2 text-sm flex items-center gap-2 transition-colors',
                      'hover:bg-[var(--color-muted)]',
                      'focus:outline-none focus:bg-[var(--color-muted)]',
                      item.disabled && 'opacity-50 cursor-not-allowed',
                      item.danger && 'text-[var(--color-destructive)] hover:bg-[color-mix(in_srgb,var(--color-destructive)_10%,transparent)]'
                    )}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        item.onClick?.();
                        setOpen(false);
                      } else if (e.key === 'Escape') {
                        setOpen(false);
                      }
                    }}
                  >
                    {item.icon && <span className="w-4 h-4 flex-shrink-0">{item.icon}</span>}
                    <div className="flex-1 flex flex-col">
                      <span className="font-medium">{item.label}</span>
                      {item.subLabel && <span className="text-xs text-[var(--color-muted-foreground)]">{item.subLabel}</span>}
                    </div>
                  </button>
                )}
              </React.Fragment>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ============================================================================
   TABS
   ============================================================================ */

interface Tab {
  value: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  count?: number;
}

interface TabsProps {
  tabs: Tab[];
  value: string;
  onChange: (value: string) => void;
  variant?: 'default' | 'segmented' | 'pills';
  className?: string;
}

export function Tabs({ tabs, value, onChange, variant = 'default', className }: TabsProps) {
  const variantClasses = {
    default: 'bg-[var(--color-muted)] p-1 rounded-lg',
    segmented: 'bg-transparent border-b border-[var(--color-border)]',
    pills: 'bg-transparent',
  };

  const tabClasses = {
    default: (active: boolean) =>
      cn(
        'px-3 py-1.5 rounded-md text-sm font-semibold transition-all',
        active
          ? 'bg-[var(--color-card)] text-[var(--color-accent)] shadow-sm'
          : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-card)]'
      ),
    segmented: (active: boolean) =>
      cn(
        'px-4 py-2 border-b-2 text-sm font-semibold transition-all -mb-px',
        active
          ? 'border-[var(--color-accent)] text-[var(--color-accent)]'
          : 'border-transparent text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:border-[var(--color-border)]'
      ),
    pills: (active: boolean) =>
      cn(
        'px-4 py-2 rounded-lg text-sm font-semibold transition-all',
        active
          ? 'bg-[color-mix(in_srgb,var(--color-accent)_15%,transparent)] text-[var(--color-accent)]'
          : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)]'
      ),
  };

  return (
    <div className={cn(variantClasses[variant], className)} role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          role="tab"
          aria-selected={tab.value === value}
          aria-controls={`${tab.value}-panel`}
          id={`${tab.value}-tab`}
          onClick={() => !tab.disabled && onChange(tab.value)}
          disabled={tab.disabled}
          className={cn(tabClasses[variant](tab.value === value), tab.disabled && 'opacity-50 cursor-not-allowed')}
        >
          <span className="flex items-center gap-2">
            {tab.icon && <span aria-hidden="true">{tab.icon}</span>}
            {tab.label}
            {tab.count !== undefined && (
              <span
                className={cn(
                  'px-1.5 py-0.5 rounded-full text-xs',
                  tab.value === value
                    ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)]'
                    : 'bg-[var(--color-muted)] text-[var(--color-muted-foreground)]'
                )}
              >
                {tab.count}
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

/* ============================================================================
   TAB PANELS
   ============================================================================ */

interface TabPanelsProps {
  children: React.ReactNode;
}

interface TabPanelProps {
  value: string;
  children: React.ReactNode;
}

export function TabPanels({ children }: TabPanelsProps) {
  return <div>{children}</div>;
}

export function TabPanel({ value, children }: TabPanelProps) {
  return <div role="tabpanel" id={`${value}-panel`} aria-labelledby={`${value}-tab`}>{children}</div>;
}

/* ============================================================================
   SKELETON
   ============================================================================ */

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'text' | 'circular' | 'rectangular' | 'card' | 'chart' | 'table-row' | 'kpi';
  animation?: 'pulse' | 'wave' | 'none';
}

export function Skeleton({
  variant = 'text',
  animation = 'pulse',
  className,
  style,
  ...props
}: SkeletonProps) {
  const variantStyles = {
    text: { height: '1rem', width: '100%' },
    circular: { height: '3rem', width: '3rem', borderRadius: '50%' },
    rectangular: { height: '1rem', width: '100%', borderRadius: '0.5rem' },
    card: { height: '12rem', width: '100%', borderRadius: '0.75rem' },
    chart: { height: '18rem', width: '100%', borderRadius: '0.75rem' },
    'table-row': { height: '2.75rem', width: '100%' },
    kpi: { height: '6rem', width: '100%', borderRadius: '0.75rem' },
  };

  const animationStyles = {
    pulse: 'animate-pulse',
    wave: 'animate-shimmer',
    none: '',
  };

  return (
    <div
      {...props}
      className={cn(
        'bg-[var(--color-muted)]',
        animationStyles[animation],
        variantStyles[variant],
        className
      )}
      style={{ ...style, ...variantStyles[variant] }}
    />
  );
}

/* ============================================================================
   PROGRESS
   ============================================================================ */

interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  variant?: 'default' | 'success' | 'warning' | 'error';
}

export function Progress({
  value,
  max = 100,
  size = 'md',
  showLabel = false,
  variant = 'default',
  className,
  ...props
}: ProgressProps) {
  const percentage = Math.min(100, Math.max(0, (value / max) * 100));

  const sizeClasses = {
    sm: 'h-1',
    md: 'h-2',
    lg: 'h-3',
  };

  const variantColors = {
    default: 'bg-[var(--color-accent)]',
    success: 'bg-[var(--color-pnl-positive)]',
    warning: 'bg-[var(--color-warning)]',
    error: 'bg-[var(--color-destructive)]',
  };

  return (
    <div className={cn('w-full', className)} {...props}>
      <div className={cn('relative overflow-hidden rounded-full bg-[var(--color-muted)]', sizeClasses[size])}>
        <motion.div
          className={cn(
            'h-full rounded-full transition-all duration-500 ease-out',
            variantColors[variant]
          )}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: percentage / 100 }}
          style={{ transformOrigin: 'left center' }}
        />
      </div>
      {showLabel && (
        <div className="flex justify-between text-xs mt-1">
          <span className="text-[var(--color-muted-foreground)]">{value} / {max}</span>
          <span className="font-semibold tabular-nums">{percentage.toFixed(0)}%</span>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   CIRCULAR PROGRESS
   ============================================================================ */

interface CircularProgressProps {
  value: number;
  max?: number;
  size?: number;
  strokeWidth?: number;
  variant?: 'default' | 'success' | 'warning' | 'error';
  showLabel?: boolean;
}

export function CircularProgress({
  value,
  max = 100,
  size = 48,
  strokeWidth = 4,
  variant = 'default',
  showLabel = true,
}: CircularProgressProps) {
  const percentage = Math.min(100, Math.max(0, (value / max) * 100));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percentage / 100) * circumference;

  const variantColors = {
    default: 'var(--color-accent)',
    success: 'var(--color-pnl-positive)',
    warning: 'var(--color-warning)',
    error: 'var(--color-destructive)',
  };

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle
          className="text-[var(--color-muted)]"
          strokeWidth={strokeWidth}
          stroke="currentColor"
          fill="none"
          cx={size / 2}
          cy={size / 2}
          r={radius}
        />
        <motion.circle
          className="text-[var(--color-accent)]"
          strokeWidth={strokeWidth}
          stroke={variantColors[variant]}
          fill="none"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference}
          strokeLinecap="round"
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
        />
      </svg>
      {showLabel && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="font-heading font-bold tabular-nums text-sm">{percentage.toFixed(0)}%</span>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   SPINNER
   ============================================================================ */

interface SpinnerProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'default' | 'primary' | 'inverse';
}

export function Spinner({ size = 'md', variant = 'default', className, ...props }: SpinnerProps) {
  const sizeClasses = {
    sm: 'w-4 h-4 border-1.5',
    md: 'w-6 h-6 border-2',
    lg: 'w-10 h-10 border-3',
  };

  const variantColors = {
    default: 'border-[var(--color-border)] border-t-[var(--color-accent)]',
    primary: 'border-[var(--color-muted)] border-t-[var(--color-accent)]',
    inverse: 'border-[var(--color-muted)] border-t-[var(--color-foreground)]',
  };

  return (
    <div
      className={cn(
        'rounded-full animate-spin',
        sizeClasses[size],
        variantColors[variant],
        className
      )}
      {...props}
      aria-label="Loading"
      role="status"
    >
      <span className="sr-only">Loading...</span>
    </div>
  );
}

/* ============================================================================
   TOOLTIP
   ============================================================================ */

interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  position?: 'top' | 'bottom' | 'left' | 'right';
  delay?: number;
}

export function Tooltip({ content, children, position = 'top', delay = 200 }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const timeoutRef = useRef<NodeJS.Timeout>();
  const childRef = useRef<HTMLElement>(null);

  const show = () => {
    timeoutRef.current = setTimeout(() => setVisible(true), delay);
  };
  const hide = () => {
    clearTimeout(timeoutRef.current);
    setVisible(false);
  };

  const childWithProps = React.cloneElement(children, {
    ref: childRef,
    onMouseEnter: show,
    onMouseLeave: hide,
    onFocus: show,
    onBlur: hide,
  });

  const positions = {
    top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
    bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
    left: 'right-full top-1/2 -translate-y-1/2 mr-2',
    right: 'left-full top-1/2 -translate-y-1/2 ml-2',
  };

  const arrows = {
    top: 'top-full left-1/2 -translate-x-1/2 border-t-[var(--color-primary)]',
    bottom: 'bottom-full left-1/2 -translate-x-1/2 border-b-[var(--color-primary)]',
    left: 'left-full top-1/2 -translate-y-1/2 border-l-[var(--color-primary)]',
    right: 'right-full top-1/2 -translate-y-1/2 border-r-[var(--color-primary)]',
  };

  return (
    <>
      {childWithProps}
      <AnimatePresence>
        {visible && (
          <motion.div
            className={cn(
              'absolute z-[var(--z-tooltip)] px-2 py-1.5 text-xs font-medium text-[var(--color-on-primary)] bg-[var(--color-primary)] rounded shadow-lg whitespace-nowrap',
              positions[position]
            )}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.1, ease: 'easeOut' }}
            role="tooltip"
          >
            {content}
            <div className={cn('absolute w-0 h-0 border-4 border-transparent', arrows[position])} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}