import type { ReactNode } from 'react';
import './ui.css';

export type AlertTone = 'info' | 'success' | 'warning' | 'danger';

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}

const TONE_ICONS: Record<AlertTone, string> = {
  info: 'i',
  success: '✓',
  warning: '!',
  danger: '!',
};

export function Alert({
  tone = 'info',
  title,
  children,
  actions,
  onDismiss,
  dismissLabel = 'Dismiss alert',
  className,
}: AlertProps) {
  const role = tone === 'danger' || tone === 'warning' ? 'alert' : 'status';

  return (
    <div
      role={role}
      className={['cu-alert', `cu-alert-${tone}`, className ?? '']
        .filter(Boolean)
        .join(' ')}
    >
      <span className="cu-alert-icon" aria-hidden="true">
        {TONE_ICONS[tone]}
      </span>
      <div className="cu-alert-body">
        {title && <div className="cu-alert-title">{title}</div>}
        <div className="cu-alert-message">{children}</div>
        {actions && <div className="cu-alert-actions">{actions}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          className="cu-icon-close"
          aria-label={dismissLabel}
          onClick={onDismiss}
        >
          ×
        </button>
      )}
    </div>
  );
}
