import type { ReactNode } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { BrandLogo, Button, Icon } from '../ui/index.ts';
import './AppLayout.css';

export type NavSection = 'workspace' | 'admin' | 'account';

export interface NavItem {
  id: string;
  path: string;
  label: string;
  section: NavSection;
  requiresAdmin?: boolean;
}

export interface AppLayoutProps {
  pageTitle: string;
  currentPath: string;
  onNavigate: (path: string) => void;
  /** Back to where the page was opened from, for pages that open from several places. */
  onBack?: (fallback: string) => void;
  /** The left panel: menu, search and group list. */
  sidebar: ReactNode;
  /** The page draws its own header and fills the panel (an open group). */
  fill?: boolean;
  children: ReactNode;
}

/** Where the back arrow of a page leads: one level up, or to the group list. */
function parentPath(path: string): string {
  const [first, id, rest] = path.split('/').filter(Boolean);
  if ((first === 'groups' || first === 'chats') && id && rest) return `/${first}/${id}/info`;
  if ((first === 'events' || first === 'calls' || first === 'settings') && id) return `/${first}`;
  if (first === 'explore') return '/friends';
  if (first === 'blocked-users') return '/settings/privacy';
  return '/groups';
}

/** Left panel with the group list, right panel with the open page; one at a time on phones. */
export function AppLayout({
  pageTitle,
  currentPath,
  onNavigate,
  onBack = onNavigate,
  sidebar,
  fill = false,
  children,
}: AppLayoutProps) {
  const { isAuthenticated } = useAuth();

  if (!isAuthenticated) {
    return (
      <div className="cu-shell cu-shell-guest">
        <header className="cu-page-header cu-guest-header">
          <button type="button" className="cu-brand" onClick={() => onNavigate('/')}>
            <BrandLogo size={32} withName />
          </button>
          <div className="cu-guest-actions">
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/login')}>
              Sign in
            </Button>
            <Button size="sm" onClick={() => onNavigate('/register')}>
              Get started
            </Button>
          </div>
        </header>
        <main className="cu-page-scroll">
          <div className="cu-page-inner">{children}</div>
        </main>
      </div>
    );
  }

  const showsList = currentPath === '/' || currentPath === '/groups';
  const parent = parentPath(currentPath);
  const opensFromChats = /^\/(groups|chats|events)\/[^/]+/.test(currentPath);

  return (
    <div className={['cu-shell', showsList ? 'cu-shell-list' : 'cu-shell-page'].join(' ')}>
      <aside className="cu-left-panel" aria-label="Groups and menu">
        {sidebar}
      </aside>
      <main className="cu-right-panel">
        {fill || showsList ? (
          children
        ) : (
          <>
            <header className="cu-page-header">
              <button
                type="button"
                className={['cu-icon-btn', parent === '/groups' ? 'cu-phone-only' : ''].filter(Boolean).join(' ')}
                aria-label="Back"
                onClick={() => (opensFromChats ? onBack : onNavigate)(parent)}
              >
                <Icon name="back" />
              </button>
              <h1 className="cu-page-title">{pageTitle}</h1>
            </header>
            <div className="cu-page-scroll">
              <div className="cu-page-inner">{children}</div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
