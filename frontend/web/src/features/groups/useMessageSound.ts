import { useEffect, useRef } from 'react';
import { messageSound } from '../../shared/preferences/index.ts';
import type { GroupPreviews } from './groupPreviews.ts';
import type { GroupSettingsMap } from './groupSettings.ts';

/** Whether one of the groups has a new message that should be heard. */
export function hasNewMessageToHear(
  before: GroupPreviews,
  after: GroupPreviews,
  {
    userId,
    settings,
    mutedDirectIds,
    openGroupId,
  }: { userId?: string; settings: GroupSettingsMap; mutedDirectIds?: ReadonlySet<string>; openGroupId?: string },
): boolean {
  return Object.entries(after).some(([groupId, { last }]) => {
    const known = before[groupId]?.last;
    return (
      last != null &&
      known !== undefined && // Just loaded: not news.
      known?.messageId !== last.messageId &&
      Date.parse(last.createdAt) > Date.parse(known?.createdAt ?? '1970-01-01') && // Not the one before a deleted one.
      last.type !== 'SYSTEM' &&
      last.type !== 'CALL' && // It rang already.
      last.senderId !== userId &&
      groupId !== openGroupId &&
      !settings.get(groupId)?.muted &&
      !mutedDirectIds?.has(groupId)
    );
  });
}

let context: AudioContext | null = null;

/** Two short, soft notes. Browsers allow sound only after the first click on the page. */
export function playMessageSound() {
  try {
    context ??= new AudioContext();
    void context.resume();
    const start = context.currentTime + 0.02;
    for (const [frequency, at] of [[660, 0], [880, 0.09]] as const) {
      const note = context.createOscillator();
      const volume = context.createGain();
      note.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start + at);
      volume.gain.linearRampToValueAtTime(0.12, start + at + 0.01);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.18);
      note.connect(volume).connect(context.destination);
      note.start(start + at);
      note.stop(start + at + 0.2);
    }
  } catch {
    // No audio here: the unread badge is enough.
  }
}

/** Plays the message sound for news in the group list. The open chat is silent while it is in view. */
export function useMessageSound(
  previews: GroupPreviews,
  settings: GroupSettingsMap,
  userId: string | undefined,
  activeGroupId: string | undefined,
  mutedDirectIds?: ReadonlySet<string>,
) {
  const heard = useRef(previews);
  useEffect(() => {
    const before = heard.current;
    heard.current = previews;
    const openGroupId = document.visibilityState === 'visible' ? activeGroupId : undefined;
    if (messageSound.get() === 'on' && hasNewMessageToHear(before, previews, { userId, settings, mutedDirectIds, openGroupId })) {
      playMessageSound();
    }
  }, [previews, settings, userId, activeGroupId, mutedDirectIds]);
}
