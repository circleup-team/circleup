import type { HTMLAttributes, ReactNode } from 'react';
import './ui.css';

export type CardPadding = 'sm' | 'md' | 'lg';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  padding?: CardPadding;
  children: ReactNode;
}

export function Card({
  title,
  subtitle,
  actions,
  footer,
  padding = 'md',
  className,
  children,
  ...rest
}: CardProps) {
  const hasHeader = Boolean(title || subtitle || actions);

  return (
    <section
      className={['cu-card', `cu-card-${padding}`, className ?? '']
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {hasHeader && (
        <header className="cu-card-header">
          <div>
            {title && <h2 className="cu-card-title">{title}</h2>}
            {subtitle && <p className="cu-card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="cu-card-actions">{actions}</div>}
        </header>
      )}
      <div>{children}</div>
      {footer && <footer className="cu-card-footer">{footer}</footer>}
    </section>
  );
}
