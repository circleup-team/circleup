import type { MenuItem } from '../../components/ui/index.ts';
import type { GroupPreviews } from './groupPreviews.ts';
import type { GroupDto, GroupSettingsDto } from './types.ts';

/** Muted and archived groups by group ID; a group that is not in it is neither. */
export type GroupSettingsMap = ReadonlyMap<string, GroupSettingsDto>;

export type GroupSettingsChange = Partial<Pick<GroupSettingsDto, 'muted' | 'archived'>>;

/** The list without archived groups, and the archived ones, each in the order given. */
export function splitArchived(groups: readonly GroupDto[], settings: GroupSettingsMap) {
  const isArchived = (group: GroupDto) => settings.get(group.id)?.archived ?? false;
  return { listed: groups.filter((group) => !isArchived(group)), archived: groups.filter(isArchived) };
}

/** Unread messages in all of these groups together. */
export function totalUnread(groups: readonly GroupDto[], previews: GroupPreviews): number {
  return groups.reduce((sum, group) => sum + (previews[group.id]?.unread ?? 0), 0);
}

/** Mute and archive, or the way back, for one group. */
export function groupSettingsMenu(
  settings: GroupSettingsDto | undefined,
  onChange: (change: GroupSettingsChange) => void,
): MenuItem[] {
  const muted = settings?.muted ?? false;
  const archived = settings?.archived ?? false;
  return [
    {
      id: 'mute',
      label: muted ? 'Unmute' : 'Mute',
      icon: muted ? 'bell' : 'bellOff',
      onSelect: () => onChange({ muted: !muted }),
    },
    {
      id: 'archive',
      label: archived ? 'Unarchive' : 'Archive',
      icon: 'archive',
      onSelect: () => onChange({ archived: !archived }),
    },
  ];
}
