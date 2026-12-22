import { useEffect, useId, type ReactNode } from 'react';
import './ui.css';

export type DrawerSide = 'left' | 'right' | 'bottom';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  side?: DrawerSide;
  footer?: ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  children: ReactNode;
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  side = 'bottom',
  footer,
  closeOnBackdrop = true,
  closeOnEscape = true,
  children,
}: DrawerProps) {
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
      className={['cu-drawer-backdrop', `cu-drawer-backdrop-${side}`].join(' ')}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        className={['cu-drawer', `cu-drawer-${side}`].join(' ')}
      >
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
            aria-label="Close drawer"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="cu-modal-body">{children}</div>
        {footer && <div className="cu-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
