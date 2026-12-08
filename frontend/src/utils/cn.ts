/* ============================================================================
   Delta Research Terminal — Class Name Utility
   Combines clsx + tailwind-merge for conditional classes
   ============================================================================ */

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/* ============================================================================
   VARIANT HELPERS
   ============================================================================ */

export type VariantProps<T extends (...args: any[]) => string> = Parameters<T>[0];

export function createVariants<T extends Record<string, Record<string, string>>>(
  base: string,
  variants: T
) {
  return (props: Partial<{ [K in keyof T]: string }> = {}) => {
    const classes: string[] = [base];
    Object.entries(props).forEach(([key, value]) => {
      if (value && variants[key as keyof T] && variants[key as keyof T][value]) {
        classes.push(variants[key as keyof T][value]);
      }
    });
    return cn(...classes);
  };
}

/* ============================================================================
   COMMON VARIANT PATTERNS
   ============================================================================ */

export const buttonVariants = createVariants(
  'inline-flex items-center justify-center gap-2 font-semibold rounded-lg transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  {
    variant: {
      primary: 'bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:opacity-90 hover:-translate-y-px',
      secondary: 'bg-transparent text-[var(--color-foreground)] border-2 border-[var(--color-border)] hover:bg-[var(--color-muted)]',
      ghost: 'bg-transparent text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)]',
      danger: 'bg-[var(--color-destructive)] text-[var(--color-on-destructive)] hover:opacity-90 hover:-translate-y-px',
      success: 'bg-[var(--color-pnl-positive)] text-[var(--color-on-accent)] hover:opacity-90',
    },
    size: {
      sm: 'px-3 py-1.5 text-xs',
      md: 'px-5 py-2.5 text-sm',
      lg: 'px-7 py-3.5 text-base',
    },
  }
);

export const inputVariants = createVariants(
  'w-full px-3.5 py-2.5 border rounded-lg bg-[var(--color-card)] text-[var(--color-foreground)] text-sm font-body transition-all placeholder:text-[var(--color-muted-foreground)]',
  {
    state: {
      default: 'border-[var(--color-border)]',
      error: 'border-[var(--color-destructive)]',
      success: 'border-[var(--color-pnl-positive)]',
    },
    size: {
      sm: 'px-3 py-2 text-xs',
      md: 'px-3.5 py-2.5 text-sm',
      lg: 'px-4 py-3 text-base',
    },
  }
);

export const cardVariants = createVariants(
  'bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl transition-all',
  {
    variant: {
      default: 'p-5',
      compact: 'p-3',
      chart: 'p-0 overflow-hidden',
      interactive: 'p-5 cursor-pointer hover:border-[var(--color-accent)] hover:shadow-lg hover:-translate-y-0.5',
      kpi: 'p-4',
    },
  }
);

export const badgeVariants = createVariants(
  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wide',
  {
    variant: {
      success: 'bg-[color-mix(in_srgb,var(--color-pnl-positive)_15%,transparent)] text-[var(--color-pnl-positive)]',
      warning: 'bg-[color-mix(in_srgb,var(--color-warning)_15%,transparent)] text-[var(--color-warning)]',
      error: 'bg-[color-mix(in_srgb,var(--color-destructive)_15%,transparent)] text-[var(--color-destructive)]',
      info: 'bg-[color-mix(in_srgb,var(--color-delta)_15%,transparent)] text-[var(--color-delta)]',
      neutral: 'bg-[var(--color-muted)] text-[var(--color-muted-foreground)]',
    },
  }
);