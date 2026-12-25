import type { ReactNode } from 'react';
import { Avatar, Icon } from '../../components/ui/index.ts';

export interface GroupHeaderProps {
  id: string;
  name: string;
  status: ReactNode;
  infoOpen: boolean;
  onBack: () => void;
  onToggleInfo: () => void;
  onSearch: () => void;
  /** The call buttons. */
  calls: ReactNode;
}

/** The bar above an open chat: who it is with, calls, search and the group's info panel. */
export function GroupHeader({ id, name, status, infoOpen, onBack, onToggleInfo, onSearch, calls }: GroupHeaderProps) {
  return (
    <header className="cu-page-header cu-group-header">
      <button type="button" className="cu-icon-btn cu-phone-only" aria-label="Back to groups" onClick={onBack}>
        <Icon name="back" />
      </button>
      <button type="button" className="cu-group-title" aria-expanded={infoOpen} onClick={onToggleInfo}>
        <Avatar id={id} name={name} size={40} />
        <span>
          <h1 className="cu-page-title">{name}</h1>
          <span className="cu-group-status">{status}</span>
        </span>
      </button>
      {calls}
      <button type="button" className="cu-icon-btn" aria-label="Search messages" onClick={onSearch}>
        <Icon name="search" />
      </button>
      <button type="button" className="cu-icon-btn" aria-label="Group info" aria-expanded={infoOpen} onClick={onToggleInfo}>
        <Icon name="more" />
      </button>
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
      <button type="button" className="cu-icon-btn" aria-label="Back to chat" onClick={onBack}>
        <Icon name="back" />
      </button>
      <span className="cu-group-section-title">
        <h1 className="cu-page-title">{title}</h1>
        <span className="cu-group-status">{groupName}</span>
      </span>
    </header>
  );
}
