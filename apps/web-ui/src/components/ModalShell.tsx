import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface ModalShellProps {
  open: boolean;
  onClose?: () => void;
  title?: string;
  subtitle?: string;
  titleId?: string;
  ariaLabel?: string;
  closeLabel?: string;
  maxWidthClass?: string;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
  showCloseButton?: boolean;
  zIndexClass?: string;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function ModalShell({
  open,
  onClose,
  title,
  subtitle,
  titleId,
  ariaLabel,
  closeLabel = 'Close dialog',
  maxWidthClass = 'max-w-lg',
  closeOnEscape = true,
  closeOnBackdrop = true,
  showCloseButton = true,
  zIndexClass = 'z-50',
  headerExtra,
  footer,
  children,
}: ModalShellProps) {
  useEffect(() => {
    if (!open || !closeOnEscape || !onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 overflow-y-auto backdrop-blur-[3px]`}
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 74%, rgba(0, 0, 0, 0.45))',
      }}
      onMouseDown={(e) => {
        if (closeOnBackdrop && onClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-label={!titleId ? ariaLabel : undefined}
        className={`w-full ${maxWidthClass} max-h-[90vh] flex flex-col overflow-hidden rounded-lg`}
        style={{
          backgroundColor: 'var(--bg-pane)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        {(title || headerExtra || (showCloseButton && onClose)) && (
          <div
            className="px-5 py-4 border-b flex items-start justify-between gap-4 shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="min-w-0">
              {headerExtra}
              {title && (
                <h2
                  id={titleId}
                  className="text-base font-semibold tracking-tight m-0"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs mt-1 mb-0" style={{ color: 'var(--ink-muted)' }}>
                  {subtitle}
                </p>
              )}
            </div>
            {showCloseButton && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={closeLabel}
                className="desk-btn-ghost p-1.5 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <div className="p-5 overflow-y-auto flex-1">{children}</div>

        {footer && (
          <div
            className="px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2.5 shrink-0"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-pane-elevated)',
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
