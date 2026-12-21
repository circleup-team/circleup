import type { ReactNode } from 'react';
import './ui.css';

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <div className="cu-empty">
      {icon && <div className="cu-empty-icon" aria-hidden="true">{icon}</div>}
      <h3 className="cu-empty-title">{title}</h3>
      {description && <p className="cu-empty-description">{description}</p>}
      {action && <div className="cu-empty-action">{action}</div>}
    </div>
  );
}
