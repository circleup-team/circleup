import type { GroupPermissionsDto, SlowModeSeconds } from './types.ts';

export const SLOW_MODE_OPTIONS: readonly { value: SlowModeSeconds; label: string }[] = [
  { value: 0, label: 'Off' },
  { value: 5, label: '5s' },
  { value: 15, label: '15s' },
  { value: 30, label: '30s' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
];

export function defaultGroupPermissions(groupId: string): GroupPermissionsDto {
  return {
    groupId,
    sendMessagesMode: 'OWNER_ONLY',
    editInfoMode: 'OWNER_ONLY',
    inviteMembersMode: 'OWNER_ONLY',
    approveNewMembers: false,
    allowMemberMedia: true,
    allowMemberFiles: true,
    allowMemberVoice: true,
    allowMemberPolls: true,
    slowModeSeconds: 0,
  };
}

export function formatSlowModeLabel(seconds: number): string {
  const matched = SLOW_MODE_OPTIONS.find((option) => option.value === seconds);
  return matched ? matched.label : `${seconds}s`;
}

export function summarizeGroupPermissions(permissions: GroupPermissionsDto): string {
  const chat = permissions.sendMessagesMode === 'OWNER_ONLY' ? 'Chat: Owner only' : 'Chat: Everyone';
  const edit = permissions.editInfoMode === 'OWNER_ONLY' ? 'Edit: Owner only' : 'Edit: Everyone';
  const slow = `Slow mode: ${formatSlowModeLabel(permissions.slowModeSeconds)}`;
  return `${chat} · ${edit} · ${slow}`;
}
