import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { Badge, Button } from '../ui/index.ts';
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
  navItems: readonly NavItem[];
  onNavigate: (path: string) => void;
  headerActions?: ReactNode;
  children: ReactNode;
}

const SECTION_LABELS: Record<NavSection, string> = {
  workspace: 'Workspace',
  admin: 'Administration',
  account: 'Account',
};

const SECTION_ORDER: readonly NavSection[] = ['workspace', 'admin', 'account'];

function isNavItemActive(currentPath: string, itemPath: string): boolean {
  if (itemPath === '/') {
    return currentPath === '/';
  }
  return currentPath === itemPath || currentPath.startsWith(`${itemPath}/`);
}

export function AppLayout({
  pageTitle,
  currentPath,
  navItems,
  onNavigate,
  headerActions,
  children,
}: AppLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuToggleRef = useRef<HTMLButtonElement | null>(null);
  const { isAuthenticated, isAdmin, user } = useAuth();

  useEffect(() => {
    if (!sidebarOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
        menuToggleRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen || typeof window === 'undefined') {
      return;
    }
    const mediaQuery = window.matchMedia('(min-width: 821px)');
    const handleViewportChange = () => {
      if (mediaQuery.matches) {
        setSidebarOpen(false);
      }
    };
    mediaQuery.addEventListener('change', handleViewportChange);

    const previousOverflow = document.body.style.overflow;
    if (!mediaQuery.matches) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      mediaQuery.removeEventListener('change', handleViewportChange);
      document.body.style.overflow = previousOverflow;
    };
  }, [sidebarOpen]);

  const visibleNavItems = navItems.filter((item) => !item.requiresAdmin || isAdmin);
  const accountActive = isNavItemActive(currentPath, '/account');
  const loginActive = isNavItemActive(currentPath, '/login');
  const registerActive = isNavItemActive(currentPath, '/register');

  function handleNavClick(path: string) {
    setSidebarOpen(false);
    onNavigate(path);
  }

  return (
    <div className="cu-shell">
      <header className="cu-header">
        <div className="cu-header-left">
          <button
            ref={menuToggleRef}
            type="button"
            className="cu-menu-toggle"
            aria-label="Toggle navigation menu"
            aria-expanded={sidebarOpen}
            aria-controls="cu-app-sidebar"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            ☰
          </button>
          <button
            type="button"
            className="cu-brand"
            onClick={() => handleNavClick('/')}
          >
            <span className="cu-brand-mark" aria-hidden="true">C</span>
            <span>CircleUp</span>
          </button>
          <span className="cu-header-divider" aria-hidden="true" />
          <h1 className="cu-header-title">{pageTitle}</h1>
        </div>

        <div className="cu-header-right">
          {headerActions}
          {isAuthenticated && user ? (
            <>
              <Badge tone={isAdmin ? 'accent' : 'neutral'} className="cu-header-role-badge">
                {user.role} · {user.region}
              </Badge>
              <Button
                variant={accountActive ? 'primary' : 'secondary'}
                size="sm"
                aria-current={accountActive ? 'page' : undefined}
                onClick={() => handleNavClick('/account')}
              >
                Account
              </Button>
            </>
          ) : (
            <>
              <Button
                variant={loginActive ? 'secondary' : 'ghost'}
                size="sm"
                aria-current={loginActive ? 'page' : undefined}
                onClick={() => handleNavClick('/login')}
              >
                Sign in
              </Button>
              <Button
                variant="primary"
                size="sm"
                aria-current={registerActive ? 'page' : undefined}
                onClick={() => handleNavClick('/register')}
              >
                Get started
              </Button>
            </>
          )}
        </div>
      </header>

      <div className="cu-body">
        {sidebarOpen && (
          <div
            className="cu-backdrop"
            aria-hidden="true"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside
          id="cu-app-sidebar"
          className={['cu-sidebar', sidebarOpen ? 'cu-sidebar-open' : '']
            .filter(Boolean)
            .join(' ')}
          aria-label="Primary navigation"
        >
          <div className="cu-sidebar-mobile-header">
            <span className="cu-sidebar-mobile-title">Navigation</span>
            <button
              type="button"
              className="cu-sidebar-close"
              aria-label="Close navigation menu"
              onClick={() => setSidebarOpen(false)}
            >
              ×
            </button>
          </div>

          <div className="cu-sidebar-sections">
            {SECTION_ORDER.map((section) => {
              const sectionItems = visibleNavItems.filter((item) => item.section === section);
              if (sectionItems.length === 0) {
                return null;
              }
              return (
                <div key={section}>
                  <div className="cu-nav-group-label">{SECTION_LABELS[section]}</div>
                  <ul className="cu-nav-list">
                    {sectionItems.map((item) => {
                      const active = isNavItemActive(currentPath, item.path);
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={['cu-nav-link', active ? 'cu-nav-link-active' : '']
                              .filter(Boolean)
                              .join(' ')}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => handleNavClick(item.path)}
                          >
                            <span>{item.label}</span>
                            {item.requiresAdmin && <Badge tone="accent">Admin</Badge>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </aside>

        <main className="cu-main">
          <div className="cu-main-inner">{children}</div>
        </main>
      </div>
    </div>
  );
}
