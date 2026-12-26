import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../components/ui/index.ts';
import { BRAND_NAME, BRAND_TAGLINE } from '../../shared/brand.ts';
import './auth.css';

const FEATURES: readonly { icon: IconName; text: string }[] = [
  { icon: 'users', text: 'Group chats and calls' },
  { icon: 'pin', text: 'Live location, only while you share it' },
  { icon: 'receipt', text: 'Split expenses and settle up' },
];

export interface AuthLayoutProps {
  title: string;
  titleId: string;
  subtitle?: ReactNode;
  children: ReactNode;
}

/** The signed-out pages: what the app is on the left, the form on the right; one column on phones. */
export function AuthLayout({ title, titleId, subtitle, children }: AuthLayoutProps) {
  return (
    <div className="cu-auth-screen">
      <div className="cu-auth-brand">
        <p className="cu-auth-brand-name">
          <span className="cu-auth-brand-mark" aria-hidden="true">{BRAND_NAME.charAt(0)}</span>
          {BRAND_NAME}
        </p>
        <p className="cu-auth-tagline">{BRAND_TAGLINE}</p>
        <ul className="cu-auth-features">
          {FEATURES.map((feature) => (
            <li key={feature.icon}>
              <Icon name={feature.icon} size={20} />
              {feature.text}
            </li>
          ))}
        </ul>
      </div>
      <section className="cu-auth-panel" aria-labelledby={titleId}>
        <h1 id={titleId} className="cu-auth-panel-title">{title}</h1>
        {subtitle && <p className="cu-auth-panel-subtitle">{subtitle}</p>}
        {children}
      </section>
    </div>
  );
}
