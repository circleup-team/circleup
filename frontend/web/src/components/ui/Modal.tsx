import { useEffect, useId, type ReactNode } from 'react';
import './ui.css';

export type ModalSize = 'sm' | 'md' | 'lg';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  footer?: ReactNode;
  size?: ModalSize;
  className?: string;
  hideHeader?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  footer,
  size = 'md',
  className,
  hideHeader = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  children,
}: ModalProps) {
  const titleId = useId();
  const subtitleId = useId();

  useEffect(() => {
    if (!open || !closeOnEscape) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeOnEscape, onClose]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="cu-modal-backdrop"
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={hideHeader ? undefined : titleId}
        aria-label={hideHeader ? title : undefined}
        aria-describedby={subtitle && !hideHeader ? subtitleId : undefined}
        className={['cu-modal', `cu-modal-${size}`, className].filter(Boolean).join(' ')}
      >
        {!hideHeader && (
          <div className="cu-modal-header">
            <div>
              <h2 id={titleId} className="cu-modal-title">
                {title}
              </h2>
              {subtitle && (
                <p id={subtitleId} className="cu-modal-subtitle">
                  {subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              className="cu-icon-close"
              aria-label="Close dialog"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        )}
        <div className="cu-modal-body">{children}</div>
        {footer && <div className="cu-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
