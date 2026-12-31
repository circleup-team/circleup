import type { GroupPermissionsDto, SlowModeSeconds } from './types.ts';

export const SLOW_MODE_OPTIONS: readonly { value: SlowModeSeconds; label: string; longLabel: string }[] = [
  { value: 0, label: 'Off', longLabel: 'Off' },
  { value: 5, label: '5s', longLabel: '5 seconds' },
  { value: 15, label: '15s', longLabel: '15 seconds' },
  { value: 30, label: '30s', longLabel: '30 seconds' },
  { value: 60, label: '1m', longLabel: '1 minute' },
  { value: 300, label: '5m', longLabel: '5 minutes' },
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
    allowMemberPins: false,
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
