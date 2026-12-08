/* ============================================================================
   Delta Research Terminal — Modal Components
   ============================================================================ */

import React, { forwardRef, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../utils/cn';
import { IconButton } from './Button';
import { X } from 'lucide-react';
import { animateIfAllowed, fadeInScale, slideInRight, slideOutRight } from '../../utils/gsap';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
  showClose?: boolean;
  closeOnOverlayClick?: boolean;
  closeOnEscape?: boolean;
  footer?: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  size = 'md',
  showClose = true,
  closeOnOverlayClick = true,
  closeOnEscape = true,
  footer,
}: ModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);

  const sizeClasses = {
    sm: 'max-w-md',
    md: 'max-w-2xl',
    lg: 'max-w-4xl',
    xl: 'max-w-6xl',
    full: 'max-w-[95vw] max-h-[95vh]',
  };

  // Focus management
  useEffect(() => {
    if (open) {
      previousActiveElement.current = document.activeElement as HTMLElement;
      modalRef.current?.focus();
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
      previousActiveElement.current?.focus();
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  // Escape key
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, closeOnEscape]);

  // GSAP animations
  useEffect(() => {
    if (!open || !modalRef.current) return;
    animateIfAllowed(() => fadeInScale(modalRef.current!));
  }, [open]);

  if (!open) return null;

  return (
    <AnimatePresence mode="wait">
      <motion.div
        className="fixed inset-0 z-[var(--z-modal-backdrop)] flex items-center justify-center p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15, ease: 'easeOut' }}
        onClick={closeOnOverlayClick ? onClose : undefined}
        role="presentation"
      >
        <motion.div
          ref={modalRef}
          className={cn(
            'w-full bg-[var(--color-card)] border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden flex flex-column',
            sizeClasses[size]
          )}
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={{ duration: 0.2, ease: [0.34, 1.56, 0.64, 1] }}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? 'modal-title' : undefined}
          aria-describedby={description ? 'modal-description' : undefined}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          {(title || showClose) && (
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
              <div>
                {title && (
                  <h2 id="modal-title" className="text-lg font-semibold text-[var(--color-foreground)]">
                    {title}
                  </h2>
                )}
                {description && (
                  <p id="modal-description" className="text-sm text-[var(--color-muted-foreground)] mt-0.5">
                    {description}
                  </p>
                )}
              </div>
              {showClose && (
                <IconButton
                  size="md"
                  variant="ghost"
                  aria-label="Close"
                  onClick={onClose}
                >
                  <X width="20" height="20" />
                </IconButton>
              )}
            </div>
          )}
          <div className="flex-1 overflow-y-auto p-6">{children}</div>
          {footer && (
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
              {footer}
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

/* ============================================================================
   SLIDEOVER PANEL
   ============================================================================ */

interface SlideoverProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  width?: number | string;
  footer?: React.ReactNode;
}

export function Slideover({ open, onClose, title, children, width = 400, footer }: SlideoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && panelRef.current) {
      animateIfAllowed(() => slideInRight(panelRef.current!));
    }
  }, [open]);

  const handleClose = () => {
    animateIfAllowed(
      () => slideOutRight(panelRef.current!, { onComplete: onClose }),
      onClose
    );
  };

  if (!open) return null;

  return (
    <>
      <motion.div
        className="fixed inset-0 z-[var(--z-modal-backdrop)] bg-black/50 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={handleClose}
      />
      <motion.div
        ref={panelRef}
        className={cn(
          'fixed top-0 right-0 bottom-0 z-[var(--z-modal)] bg-[var(--color-card)] border-l border-[var(--color-border)] shadow-xl flex flex-col',
          typeof width === 'number' ? `w-[${width}px]` : width
        )}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ duration: 0.3, ease: [0.34, 1.56, 0.64, 1] }}
      >
        {(title || footer) && (
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)]">
            {title && <h2 className="text-lg font-semibold">{title}</h2>}
            <IconButton size="md" variant="ghost" aria-label="Close" onClick={handleClose}>
              <X width="20" height="20" />
            </IconButton>
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-3 p-4 border-t border-[var(--color-border)]">
            {footer}
          </div>
        )}
      </motion.div>
    </>
  );
}

/* ============================================================================
   CONFIRMATION MODAL
   ============================================================================ */

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'primary' | 'warning';
  loading?: boolean;
  requireTyping?: string; // Text user must type to confirm
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'danger',
  loading = false,
  requireTyping,
}: ConfirmModalProps) {
  const [typedText, setTypedText] = React.useState('');

  const variantColors = {
    danger: 'bg-[var(--color-destructive)] hover:opacity-90',
    primary: 'bg-[var(--color-accent)] hover:opacity-90',
    warning: 'bg-[var(--color-warning)] hover:opacity-90',
  };

  const canConfirm = requireTyping ? typedText === requireTyping : true;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button
            type="button"
            className="px-4 py-2 rounded-lg font-semibold text-sm border-2 border-[var(--color-border)] hover:bg-[var(--color-muted)] transition-colors"
            onClick={onClose}
            disabled={loading}
          >
            {cancelText}
          </button>
          <button
            type="button"
            className={cn(
              'px-4 py-2 rounded-lg font-semibold text-sm transition-all',
              variantColors[variant],
              !canConfirm && 'opacity-50 cursor-not-allowed'
            )}
            onClick={canConfirm ? () => { onConfirm(); onClose(); } : undefined}
            disabled={loading || !canConfirm}
          >
            {loading ? 'Processing...' : confirmText}
          </button>
        </>
      }
    >
      <p className="text-[var(--color-muted-foreground)] mb-4">{message}</p>
      {requireTyping && (
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5">
            Type "{requireTyping}" to confirm
          </label>
          <input
            type="text"
            value={typedText}
            onChange={(e) => setTypedText(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-foreground)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
            placeholder={requireTyping}
            autoFocus
          />
        </div>
      )}
    </Modal>
  );
}

/* ============================================================================
   ALERT MODAL (Simple)
   ============================================================================ */

interface AlertModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  message: string;
  variant?: 'info' | 'success' | 'warning' | 'error';
  actionText?: string;
  onAction?: () => void;
}

export function AlertModal({
  open,
  onClose,
  title,
  message,
  variant = 'info',
  actionText,
  onAction,
}: AlertModalProps) {
  const variantIcons = {
    info: <svg className="text-[var(--color-delta)]" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>,
    success: <svg className="text-[var(--color-pnl-positive)]" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>,
    warning: <svg className="text-[var(--color-warning)]" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>,
    error: <svg className="text-[var(--color-destructive)]" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>,
  };

  return (
    <Modal open={open} onClose={onClose} title={title} size="sm" footer={
      <>
        {actionText && onAction && (
          <button
            type="button"
            className="px-4 py-2 rounded-lg font-semibold text-sm bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:opacity-90 transition-all"
            onClick={() => { onAction(); onClose(); }}
          >
            {actionText}
          </button>
        )}
        <button
          type="button"
          className="px-4 py-2 rounded-lg font-semibold text-sm border-2 border-[var(--color-border)] hover:bg-[var(--color-muted)] transition-colors"
          onClick={onClose}
        >
          OK
        </button>
      </>
    }>
      <div className="flex items-start gap-4">
        <div className="flex-shrink-0 mt-1">{variantIcons[variant]}</div>
        <div className="flex-1">
          <p className="text-[var(--color-muted-foreground)]">{message}</p>
        </div>
      </div>
    </Modal>
  );
}