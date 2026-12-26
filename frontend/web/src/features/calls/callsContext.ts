import { createContext, useContext } from 'react';
import type { CallsClient } from './callsClient.ts';
import type { NotificationPayload } from './callSignals.ts';
import type { RingAlertPermission } from './ringAlerts.ts';
import { CallsApiError, type CallSignal, type CallType, type IncomingCall } from './types.ts';

/** Ring alerts outside the page: system notifications and the ringtone (D-14). */
export interface RingAlertsControls {
  permission: RingAlertPermission;
  soundOn: boolean;
  /** Asks for notification permission; call it from a click. */
  enable: () => Promise<RingAlertPermission>;
  setSoundOn: (on: boolean) => void;
  /** Shows a sample notification; resolves false when it could not be shown. */
  sendTest: () => Promise<boolean>;
}

export interface CallsContextValue {
  client: CallsClient;
  /** The ring on screen now, if any. */
  incomingCall: IncomingCall | null;
  incomingGroupName: string | null;
  incomingCallerName: string | null;
  incomingBusy: boolean;
  acceptIncoming: () => void;
  declineIncoming: () => Promise<void>;
  /** Hides the ring without answering it (the call keeps ringing for the others). */
  dismissIncoming: () => void;
  /** Starts a call in the group, ringing everyone or only {@code memberIds}, and opens the call screen. */
  startCall: (groupId: string, type: 'AUDIO' | 'VIDEO', memberIds?: readonly string[] | null) => Promise<void>;
  /** Starts a 1:1 personal call and opens the call screen. */
  startDirectCall: (targetUserId: string, type: 'AUDIO' | 'VIDEO', conversationId?: string | null) => Promise<void>;
  /** Opens the call screen and joins straight away. */
  openCall: (callId: string, options?: { autoJoin?: boolean }) => void;
  /** The call this tab is in; rings for it are not shown. */
  setCurrentCallId: (callId: string | null) => void;
  /** Listens for call signals from the notification stream; returns the unsubscribe function. */
  subscribe: (listener: (signal: CallSignal) => void) => () => void;
  /** Listens for every notification on the stream (not only calls); returns the unsubscribe function. */
  subscribeNotifications: (listener: (notification: NotificationPayload) => void) => () => void;
  /** Whether the notification stream is connected. */
  connected: boolean;
  ringAlerts: RingAlertsControls;
}

export const CallsContext = createContext<CallsContextValue | null>(null);

export function useCalls(): CallsContextValue {
  const ctx = useContext(CallsContext);
  if (!ctx) {
    throw new Error('useCalls must be used within a CallsProvider');
  }
  return ctx;
}

export function useOptionalCalls(): CallsContextValue | null {
  return useContext(CallsContext);
}

/** Starts a 1:1 direct call, or opens the existing open call between both users on 409 conflict. */
export async function startOrOpenDirectCall(
  calls: Pick<CallsContextValue, 'startDirectCall' | 'openCall' | 'client'>,
  targetUserId: string,
  type: CallType,
  conversationId?: string | null,
): Promise<void> {
  try {
    await calls.startDirectCall(targetUserId, type, conversationId);
  } catch (err) {
    if (err instanceof CallsApiError && err.status === 409) {
      const existing = await calls.client.getActiveDirectCall(targetUserId).catch(() => null);
      if (existing) {
        calls.openCall(existing.callId, { autoJoin: true });
        return;
      }
    }
    throw err;
  }
}

const autoJoinIntents = new Set<string>();
const autoJoinListeners = new Set<(callId: string) => void>();

/** Remembers that the call screen for {@code callId} should join without the pre-join step. */
export function requestAutoJoin(callId: string): void {
  autoJoinIntents.add(callId);
  for (const listener of Array.from(autoJoinListeners)) listener(callId);
}

/** For a call screen that is already open when its call is answered again; returns the unsubscribe function. */
export function onAutoJoin(listener: (callId: string) => void): () => void {
  autoJoinListeners.add(listener);
  return () => {
    autoJoinListeners.delete(listener);
  };
}

/** Whether an auto-join was asked for; does not consume it (safe in render under StrictMode). */
export function hasAutoJoin(callId: string): boolean {
  return autoJoinIntents.has(callId);
}

export function clearAutoJoin(callId: string): void {
  autoJoinIntents.delete(callId);
}
