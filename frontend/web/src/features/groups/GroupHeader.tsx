import { useRef, useState, type ReactNode } from 'react';
import { Icon, PopupMenu, useNarrow, type MenuItem } from '../../components/ui/index.ts';
import { GroupAvatar } from '../../shared/photos/index.ts';
import { CallButtonView, type CallButtonViewProps } from '../calls/CallButton.tsx';
import { COMPACT_WIDTH } from './headerWidth.ts';

export interface GroupHeaderProps {
  id: string;
  name: string;
  avatarUrl?: string | null;
  status: ReactNode;
  /** Highlights the status line when someone is actively typing or recording. */
  typing?: boolean;
  infoOpen: boolean;
  onBack: () => void;
  onToggleInfo: () => void;
  onSearch: () => void;
  /** The group's call; null when calls are not available. */
  call: Omit<CallButtonViewProps, 'compact'> | null;
  /** The dialog that asks whom to call; kept apart from the buttons, which come and go with the width. */
  callPicker?: ReactNode;
}

/** The bar above an open chat: who it is with, calls, search and the group's info panel. */
export function GroupHeader({
  id,
  name,
  avatarUrl,
  status,
  typing = false,
  infoOpen,
  onBack,
  onToggleInfo,
  onSearch,
  call,
  callPicker,
}: GroupHeaderProps) {
  const headerRef = useRef<HTMLElement | null>(null);
  const compact = useNarrow(headerRef, COMPACT_WIDTH);
  const [menuOpen, setMenuOpen] = useState(false);
  const canStart = call && !call.inCall && !(call.activeCall && call.activeCall.status !== 'ENDED');
  const menuItems: MenuItem[] = [
    ...(call?.inCall && call.onReturnToCall
      ? [{ id: 'return-call', label: 'Return to call', icon: 'phone' as const, onSelect: call.onReturnToCall }]
      : []),
    ...(canStart
      ? [
          { id: 'video', label: 'Video call', icon: 'video' as const, onSelect: () => call.onStart('VIDEO') },
          { id: 'audio', label: 'Audio call', icon: 'phone' as const, onSelect: () => call.onStart('AUDIO') },
        ]
      : []),
    { id: 'search', label: 'Search messages', icon: 'search', onSelect: onSearch },
    { id: 'info', label: 'Group info', icon: 'info', onSelect: onToggleInfo },
  ];
  return (
    <header className="cu-page-header cu-group-header" ref={headerRef}>
      <button type="button" className="cu-icon-btn cu-phone-only" aria-label="Back to groups" onClick={onBack}>
        <Icon name="back" />
      </button>
      <button type="button" className="cu-group-title" aria-expanded={infoOpen} onClick={onToggleInfo}>
        <GroupAvatar id={id} name={name} avatarUrl={avatarUrl} size={40} />
        <span>
          <h1 className="cu-page-title" title={name}>
            {name}
          </h1>
          <span className={typing ? 'cu-group-status cu-group-status-typing' : 'cu-group-status'}>
            {status}
          </span>
        </span>
      </button>
      {call && <CallButtonView {...call} compact={compact} />}
      {compact ? (
        <button
          type="button"
          className="cu-icon-btn"
          aria-label="More"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="more" />
        </button>
      ) : (
        <>
          <button type="button" className="cu-icon-btn" aria-label="Search messages" onClick={onSearch}>
            <Icon name="search" />
          </button>
          <button
            type="button"
            className="cu-icon-btn"
            aria-label="Group info"
            aria-expanded={infoOpen}
            onClick={onToggleInfo}
          >
            <Icon name="more" />
          </button>
        </>
      )}
      {compact && menuOpen && (
        <PopupMenu label="Chat" className="cu-group-header-menu" items={menuItems} onClose={() => setMenuOpen(false)} />
      )}
      {callPicker}
    </header>
  );
}

export interface SectionHeaderProps {
  title: string;
  groupName: string;
  onBack: () => void;
}

/** The bar above Expenses, Events and the other parts of a group. */
export function SectionHeader({ title, groupName, onBack }: SectionHeaderProps) {
  return (
    <header className="cu-page-header">
      <button type="button" className="cu-icon-btn" aria-label="Back" onClick={onBack}>
        <Icon name="back" />
      </button>
      <span className="cu-group-section-title">
        <h1 className="cu-page-title">{title}</h1>
        <span className="cu-group-status">{groupName}</span>
      </span>
    </header>
  );
}
