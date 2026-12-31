import { useRef, useState } from 'react';
import { Button, Icon, PopupMenu, useNarrow, type MenuItem } from '../../components/ui/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import type { CallType } from '../calls/types.ts';
import { COMPACT_WIDTH } from '../groups/headerWidth.ts';

export interface DirectHeaderProps {
  userId: string;
  name: string;
  status: string;
  /** Highlights the status line when the peer is actively typing or recording. */
  typing?: boolean;
  online?: boolean;
  /** Without it calls are not offered. */
  onCall?: (type: CallType) => void;
  callingType: CallType | null;
  /** The chat can be read only. */
  canCall: boolean;
  inCall?: boolean;
  onReturnToCall?: () => void;
  onBack: () => void;
  onSearch: () => void;
  onOpenProfile: () => void;
}

/** The bar above a personal chat: who it is with, calls, search and their profile. */
export function DirectHeader({
  userId,
  name,
  status,
  typing = false,
  online,
  onCall,
  callingType,
  canCall,
  inCall = false,
  onReturnToCall,
  onBack,
  onSearch,
  onOpenProfile,
}: DirectHeaderProps) {
  const headerRef = useRef<HTMLElement | null>(null);
  const compact = useNarrow(headerRef, COMPACT_WIDTH);
  const [menuOpen, setMenuOpen] = useState(false);

  const callButton = (type: CallType) => (
    <button
      type="button"
      className="cu-icon-btn"
      aria-label={`${type === 'VIDEO' ? 'Video' : 'Audio'} call ${name}`}
      title={type === 'VIDEO' ? 'Video call' : 'Audio call'}
      aria-busy={callingType === type}
      disabled={!canCall || callingType !== null}
      onClick={() => onCall?.(type)}
    >
      <Icon name={type === 'VIDEO' ? 'video' : 'phone'} />
    </button>
  );
  const menuItems: MenuItem[] = [
    ...(inCall && onReturnToCall
      ? [{ id: 'return-call', label: 'Return to call', icon: 'phone' as const, onSelect: onReturnToCall }]
      : onCall && canCall
        ? [{ id: 'video', label: 'Video call', icon: 'video' as const, onSelect: () => onCall('VIDEO') }]
        : []),
    { id: 'search', label: 'Search messages', icon: 'search', onSelect: onSearch },
    { id: 'profile', label: 'Profile', icon: 'user', onSelect: onOpenProfile },
  ];

  return (
    <header className="cu-page-header cu-group-header" ref={headerRef}>
      <button type="button" className="cu-icon-btn cu-phone-only" aria-label="Back to chats" onClick={onBack}>
        <Icon name="back" />
      </button>
      <button type="button" className="cu-group-title" aria-label={`Open profile for ${name}`} onClick={onOpenProfile}>
        <UserAvatar id={userId} name={name} size={40} online={online} />
        <span>
          <h1 className="cu-page-title">{name}</h1>
          <span className={typing ? 'cu-group-status cu-group-status-typing' : 'cu-group-status'}>
            {status}
          </span>
        </span>
      </button>
      {inCall && onReturnToCall ? (
        <div className="cu-call-button-group" role="group" aria-label="Active call">
          <Button variant="primary" size="sm" onClick={onReturnToCall}>
            Return to call
          </Button>
        </div>
      ) : (
        onCall && canCall && (
          <div className="cu-call-button-group" role="group" aria-label="Start a direct call">
            {!compact && callButton('VIDEO')}
            {callButton('AUDIO')}
          </div>
        )
      )}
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
          <button type="button" className="cu-icon-btn" aria-label="Contact info" onClick={onOpenProfile}>
            <Icon name="more" />
          </button>
        </>
      )}
      {compact && menuOpen && (
        <PopupMenu label="Chat" className="cu-group-header-menu" items={menuItems} onClose={() => setMenuOpen(false)} />
      )}
    </header>
  );
}
