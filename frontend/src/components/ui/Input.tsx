/* ============================================================================
   Delta Research Terminal — Input Components
   ============================================================================ */

import React, { forwardRef, useId } from 'react';
import { cn, inputVariants } from '../../utils/cn';

interface InputProps {
  label?: string;
  hint?: string;
  error?: string;
  state?: 'default' | 'error' | 'success';
  size?: 'sm' | 'md' | 'lg';
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  showToggle?: boolean;
  type?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  className?: string;
  onChange?: (value: string) => void;
  value?: string;
  defaultValue?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  placeholder?: string;
  onBlur?: () => void;
  onFocus?: () => void;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      hint,
      error,
      state = 'default',
      size = 'md',
      leftIcon,
      rightIcon,
      showToggle = false,
      className,
      id: providedId,
      type = 'text',
      disabled,
      required,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;

    const inputClasses = inputVariants({ state, size });
    const wrapperClasses = cn('relative w-full', className);

    const toggleType = showToggle && type === 'password' ? 'text' : type;
    const [showPassword, setShowPassword] = React.useState(false);

    return (
      <div className={wrapperClasses}>
        {label && (
          <label
            htmlFor={id}
            className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5"
          >
            {label}
            {required && <span className="text-[var(--color-destructive)] ml-1" aria-hidden="true">*</span>}
          </label>
        )}
        <div className="relative">
          {leftIcon && (
            <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-[var(--color-muted-foreground)]">
              {leftIcon}
            </div>
          )}
          <input
            ref={ref}
            id={id}
            type={showPassword ? 'text' : toggleType}
            className={cn(
              inputClasses,
              leftIcon && 'pl-10',
              (rightIcon || showToggle) && 'pr-10',
              disabled && 'opacity-50 cursor-not-allowed'
            )}
            disabled={disabled}
            required={required}
            aria-describedby={describedBy}
            aria-invalid={state === 'error'}
            {...props}
          />
          {showToggle && (
            <button
              type="button"
              className="absolute inset-y-0 right-0 flex items-center pr-3 text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] transition-colors"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                  <line x1="1" y1="1" x2="23" y2="23"></line>
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              )}
            </button>
          )}
          {rightIcon && !showToggle && (
            <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-[var(--color-muted-foreground)]">
              {rightIcon}
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} className="mt-1.5 text-xs text-[var(--color-destructive)]" role="alert">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={hintId} className="mt-1.5 text-xs text-[var(--color-muted-foreground)]">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

/* ============================================================================
   TEXTAREA
   ============================================================================ */

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
  state?: 'default' | 'error' | 'success';
  size?: 'sm' | 'md' | 'lg';
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      label,
      hint,
      error,
      state = 'default',
      size = 'md',
      className,
      id: providedId,
      disabled,
      required,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;

    const inputClasses = inputVariants({ state, size });
    const wrapperClasses = cn('w-full', className);

    return (
      <div className={wrapperClasses}>
        {label && (
          <label
            htmlFor={id}
            className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5"
          >
            {label}
            {required && <span className="text-[var(--color-destructive)] ml-1" aria-hidden="true">*</span>}
          </label>
        )}
        <textarea
          ref={ref}
          id={id}
          className={cn(inputClasses, 'resize-y min-h-[80px]', disabled && 'opacity-50 cursor-not-allowed')}
          disabled={disabled}
          required={required}
          aria-describedby={describedBy}
          aria-invalid={state === 'error'}
          {...props}
        />
        {error && (
          <p id={errorId} className="mt-1.5 text-xs text-[var(--color-destructive)]" role="alert">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={hintId} className="mt-1.5 text-xs text-[var(--color-muted-foreground)]">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

/* ============================================================================
   SELECT (Custom Dropdown)
   ============================================================================ */

interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  icon?: React.ReactNode;
}

interface SelectProps {
  label?: string;
  hint?: string;
  error?: string;
  state?: 'default' | 'error' | 'success';
  size?: 'sm' | 'md' | 'lg';
  options: SelectOption[];
  placeholder?: string;
  compact?: boolean;
  align?: 'left' | 'right';
  searchable?: boolean;
  multiple?: boolean;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  className?: string;
  onChange?: (value: string) => void;
  value?: string;
  defaultValue?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      label,
      hint,
      error,
      state = 'default',
      size = 'md',
      options,
      placeholder,
      compact = false,
      align = 'left',
      searchable = false,
      multiple = false,
      className,
      id: providedId,
      disabled,
      required,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;

    const inputClasses = inputVariants({ state, size });
    const wrapperClasses = cn('w-full', className);
    const [isOpen, setIsOpen] = React.useState(false);
    const selectRef = React.useRef<HTMLDivElement>(null);

    // Close on outside click
    React.useEffect(() => {
      function handleClickOutside(event: MouseEvent) {
        if (selectRef.current && !selectRef.current.contains(event.target as Node)) {
          setIsOpen(false);
        }
      }
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    if (searchable) {
      // For searchable selects, we'd need a more complex implementation
      // For now, fall back to native select with a note
      console.warn('Searchable select not yet implemented, using native select');
    }

    const alignClass = align === 'right' ? 'text-right' : '';

    return (
      <div className={wrapperClasses} ref={selectRef}>
        {label && (
          <label
            htmlFor={id}
            className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5"
          >
            {label}
            {required && <span className="text-[var(--color-destructive)] ml-1" aria-hidden="true">*</span>}
          </label>
        )}
        <div className="relative">
          <select
            ref={ref}
            id={id}
            className={cn(
              inputClasses,
              'appearance-none pr-10',
              disabled && 'opacity-50 cursor-not-allowed',
              compact && 'py-1.5 text-xs',
              alignClass
            )}
            disabled={disabled}
            required={required}
            multiple={multiple}
            aria-describedby={describedBy}
            aria-invalid={state === 'error'}
            onClick={() => !disabled && setIsOpen(!isOpen)}
            onBlur={() => setIsOpen(false)}
            {...props}
          >
            {placeholder && (
              <option value="" disabled>
                {placeholder}
              </option>
            )}
            {options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))}
          </select>
          <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-[var(--color-muted-foreground)]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </div>
        </div>
        {error && (
          <p id={errorId} className="mt-1.5 text-xs text-[var(--color-destructive)]" role="alert">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={hintId} className="mt-1.5 text-xs text-[var(--color-muted-foreground)]">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';

/* ============================================================================
   CUSTOM SELECT (Full-featured dropdown)
   ============================================================================ */

interface CustomSelectProps {
  label?: string;
  hint?: string;
  error?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  compact?: boolean;
  align?: 'left' | 'right';
  ariaLabel: string;
  searchable?: boolean;
}

export function CustomSelect({
  label,
  hint,
  error,
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  required = false,
  compact = false,
  align = 'left',
  ariaLabel,
  searchable = false,
}: CustomSelectProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const generatedId = useId();
  const id = generatedId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  const filteredOptions = searchable
    ? options.filter((opt) => opt.label.toLowerCase().includes(searchQuery.toLowerCase()))
    : options;

  React.useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
      if (buttonRef.current && !buttonRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const alignClass = align === 'right' ? 'right-0' : 'left-0';
  const widthClass = compact ? 'w-auto min-w-[160px]' : 'w-full';

  return (
    <div className="relative" data-select-root>
      {label && (
        <label
          className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5"
        >
          {label}
          {required && <span className="text-[var(--color-destructive)] ml-1" aria-hidden="true">*</span>}
        </label>
      )}
      <div className="relative" ref={buttonRef}>
        <button
          type="button"
          id={id}
          className={cn(
            'w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg border transition-all',
            'bg-[var(--color-card)] text-[var(--color-foreground)]',
            'border-[var(--color-border)] hover:border-[var(--color-accent)]',
            'focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:ring-offset-2 focus:ring-offset-[var(--color-background)]',
            'disabled:opacity-50 disabled:cursor-not-allowed',
            compact && 'px-3 py-1.5 text-xs',
            align === 'right' && 'text-right'
          )}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          aria-controls={`${id}-listbox`}
          onClick={() => !disabled && setIsOpen(!isOpen)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setIsOpen(!isOpen);
            } else if (e.key === 'Escape') {
              setIsOpen(false);
            }
          }}
        >
          <span className={cn('truncate flex-1', value ? '' : 'text-[var(--color-muted-foreground)]')}>
            {value ? options.find((o) => o.value === value)?.label : placeholder}
          </span>
          <svg
            className={cn('w-4 h-4 flex-shrink-0 ml-2 text-[var(--color-muted-foreground)]', isOpen && 'rotate-180')}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>

        {isOpen && (
          <div
            ref={dropdownRef}
            id={`${id}-listbox`}
            role="listbox"
            aria-label={ariaLabel}
            className={cn(
              'absolute z-[var(--z-dropdown)] mt-1.5 rounded-lg border-[var(--color-border)] bg-[var(--color-card)] shadow-xl overflow-hidden',
              widthClass,
              alignClass
            )}
          >
            {searchable && (
              <input
                type="text"
                className="w-full px-3 py-2 text-sm border-b border-[var(--color-border)] bg-transparent focus:outline-none placeholder:text-[var(--color-muted-foreground)]"
                placeholder="Search..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                autoFocus
              />
            )}
            <div className="max-h-60 overflow-y-auto">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-sm text-[var(--color-muted-foreground)] text-center">
                  No options found
                </div>
              ) : (
                filteredOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    className={cn(
                      'w-full px-3 py-2 text-sm flex items-center gap-2 transition-colors',
                      'hover:bg-[var(--color-muted)]',
                      option.value === value && 'bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-[var(--color-accent)]',
                      option.disabled && 'opacity-50 cursor-not-allowed'
                    )}
                    disabled={option.disabled}
                    onClick={() => {
                      if (!option.disabled) {
                        onChange(option.value);
                        setIsOpen(false);
                      }
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {option.icon && <span aria-hidden="true">{option.icon}</span>}
                    <span>{option.label}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
      {error && <p id={errorId} className="mt-1.5 text-xs text-[var(--color-destructive)]" role="alert">{error}</p>}
      {hint && !error && <p id={hintId} className="mt-1.5 text-xs text-[var(--color-muted-foreground)]">{hint}</p>}
    </div>
  );
}