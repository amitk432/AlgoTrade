/* ============================================================================
   Delta Research Terminal — Button Component
   ============================================================================ */

import React, { forwardRef } from 'react';
import { cn, buttonVariants } from '../../utils/cn';
import { motion } from 'motion/react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
  asChild?: boolean;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      leftIcon,
      rightIcon,
      fullWidth = false,
      asChild = false,
      className,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const isDisabled = disabled || loading;

    const baseClasses = buttonVariants({ variant, size });
    const widthClass = fullWidth ? 'w-full' : '';

    const Component = asChild ? React.Fragment : 'button';

    return (
      <Component {...props} ref={ref} className={cn(baseClasses, widthClass, className)} disabled={isDisabled} aria-busy={loading}>
        {loading && (
          <svg
            className="animate-spin h-4 w-4"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}
        {!loading && leftIcon && <span aria-hidden="true">{leftIcon}</span>}
        <span className={loading ? 'opacity-0' : ''}>{children}</span>
        {!loading && rightIcon && <span aria-hidden="true">{rightIcon}</span>}
      </Component>
    );
  }
);

Button.displayName = 'Button';

/* ============================================================================
   ICON BUTTON
   ============================================================================ */

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'ghost' | 'primary' | 'secondary';
  'aria-label': string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ size = 'md', variant = 'ghost', 'aria-label': ariaLabel, className, children, ...props }, ref) => {
    const sizeClasses = {
      sm: 'h-8 w-8',
      md: 'h-10 w-10',
      lg: 'h-12 w-12',
    };

    const variantClasses = {
      ghost: 'bg-transparent text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)]',
      primary: 'bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:opacity-90',
      secondary: 'bg-transparent text-[var(--color-foreground)] border-2 border-[var(--color-border)] hover:bg-[var(--color-muted)]',
    };

    return (
      <button
        ref={ref}
        className={cn(
          'inline-flex items-center justify-center rounded-lg transition-all',
          sizeClasses[size],
          variantClasses[variant],
          className
        )}
        aria-label={ariaLabel}
        {...props}
      >
        {children}
      </button>
    );
  }
);

IconButton.displayName = 'IconButton';

/* ============================================================================
   TOGGLE BUTTON
   ============================================================================ */

interface ToggleButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  pressed: boolean;
  'aria-label': string;
}

export const ToggleButton = forwardRef<HTMLButtonElement, ToggleButtonProps>(
  ({ pressed, 'aria-label': ariaLabel, className, children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(
          'inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold transition-all',
          pressed
            ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)]'
            : 'bg-transparent text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)]',
          className
        )}
        aria-label={ariaLabel}
        aria-pressed={pressed}
        {...props}
      >
        {children}
      </button>
    );
  }
);

ToggleButton.displayName = 'ToggleButton';

export { Button as default };