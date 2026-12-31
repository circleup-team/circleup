import { useState } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { useInstallPrompt } from '../../shared/pwa/index.ts';
import { setThemeMode, useTheme } from '../../shared/theme/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { Icon, PopupMenu, type MenuItem } from '../ui/index.ts';
import type { NavItem } from './AppLayout.tsx';
import { menuPages } from './menuPages.ts';

export interface MainMenuProps {
  navItems: readonly NavItem[];
  unreadNotifications: number;
  /** Friend requests that wait for an answer. */
  friendRequests?: number;
  onNavigate: (path: string) => void;
  onNewGroup: () => void;
  onNewChat?: () => void;
}

/** The menu button at the top left and the menu it opens. */
export function MainMenu({
  navItems,
  unreadNotifications,
  friendRequests = 0,
  onNavigate,
  onNewGroup,
  onNewChat,
}: MainMenuProps) {
  const [open, setOpen] = useState(false);
  const { user, isAdmin } = useAuth();
  const { dark } = useTheme();
  const { canInstall, install } = useInstallPrompt();

  const pages: MenuItem[] = menuPages(navItems, { isAdmin, unreadNotifications, friendRequests }).map(
    ({ id, label, icon, path, count }) => ({
      id,
      label,
      icon,
      onSelect: () => onNavigate(path),
      badge: count > 0 ? <span className="cu-count">{count > 99 ? '99+' : count}</span> : undefined,
    }),
  );

  const showNewChat = Boolean(onNewChat && isFlagOn('FEATURE_DIRECT_CHAT'));

  const items: MenuItem[] = [
    { id: 'profile', label: 'My profile', icon: 'user', onSelect: () => onNavigate('/settings/profile') },
    ...(showNewChat
      ? [{ id: 'new-chat', label: 'New chat', icon: 'send' as const, onSelect: () => onNewChat?.(), divider: true }]
      : []),
    { id: 'new-group', label: 'New group', icon: 'users', onSelect: onNewGroup, divider: !showNewChat },
    ...pages,
    { id: 'settings', label: 'Settings', icon: 'settings', onSelect: () => onNavigate('/settings'), divider: true },
    ...(canInstall
      ? [{ id: 'install-app', label: 'Install app', icon: 'download' as const, onSelect: () => void install() }]
      : []),
    {
      id: 'theme',
      label: dark ? 'Light mode' : 'Dark mode',
      icon: dark ? 'sun' : 'moon',
      onSelect: () => setThemeMode(dark ? 'light' : 'dark'),
    },
  ];

  return (
    <div className="cu-main-menu">
      <button
        type="button"
        className="cu-icon-btn"
        aria-label="Main menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="menu" />
      </button>
      {open && (
        <PopupMenu
          label="Main menu"
          className="cu-main-menu-popup"
          items={items}
          onClose={() => setOpen(false)}
          header={
            user && (
              <div className="cu-main-menu-user">
                <UserAvatar id={user.id} name={user.name} size={42} />
                <span>
                  <strong>{user.name}</strong>
                  <small>{user.email}</small>
                </span>
              </div>
            )
          }
        />
      )}
    </div>
  );
}
