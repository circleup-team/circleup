import type { DeviceProblems } from './callDevices.ts';
import { resolveCallsApiRoot } from './callsClient.ts';
import { callPath } from './callSignals.ts';
import type { CallDto, CallScope, CallType, JoinCallResponse } from './types.ts';

/** High-level state of the user's call lifecycle owned by CallsProvider. */
export type CallSessionStatus =
  | 'idle'
  | 'ringing-in'
  | 'ringing-out'
  | 'connecting'
  | 'active'
  | 'ended';

export type CallViewMode = 'full' | 'minimised';

export type CallConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export type CallLeaveTarget = 'leave' | 'end';

export interface ActiveCallSession {
  callId: string;
  join: JoinCallResponse;
  callType: CallType;
  callScope: CallScope;
  groupId: string | null;
  conversationId: string | null;
  peerId: string | null;
  groupName: string;
  memberIds: readonly string[];
  names: ReadonlyMap<string, string>;
  canEnd: boolean;
  deviceProblems: DeviceProblems;
  backUrl: string;
  backLabel: string;
  /** Epoch ms when the call started (falls back to local join time if invalid). */
  startedAtMs: number;
}

export interface EndedCallSummary {
  callId: string;
  call: CallDto | null;
  groupName: string;
  backUrl: string;
  backLabel: string;
  left: boolean;
  message: string | null;
  peerId: string | null;
  groupId: string | null;
  memberIds: readonly string[];
}

export interface CallRuntimeSnapshot {
  connectionStatus: CallConnectionStatus;
  micOn: boolean;
  cameraOn: boolean;
  participantCount: number;
  backCamera: boolean;
}

export interface CallRoomControls {
  toggleMic: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
  disconnect: () => void;
}

/** Slim top bar height (excluding safe-area-inset-top) for minimised audio calls. */
export const AUDIO_BAR_HEIGHT_PX = 44;

/** Phone breakpoint matching calls.css. */
export const PIP_PHONE_BREAKPOINT = 640;

/** Extra clearance above the mobile chat composer (.cu-chat-composer) so PiP never covers Send. */
export const PIP_BOTTOM_CLEARANCE = 92;

export function isInActiveCall(status: CallSessionStatus): boolean {
  return status === 'ringing-out' || status === 'connecting' || status === 'active';
}

/** True when another call rings while this tab is already in a different active call. */
export function isBusyForIncomingCall(activeCallId: string | null, incomingCallId: string): boolean {
  return Boolean(activeCallId && activeCallId !== incomingCallId);
}

/** Toast message shown when a second incoming call is auto-declined while busy. */
export function formatBusyMissedCallMessage(
  callerName?: string | null,
  groupName?: string | null,
): string {
  const who = callerName?.trim() || groupName?.trim() || 'someone';
  return `Missed call from ${who} - you were in a call`;
}

/**
 * Red End button on minimised bar/PiP:
 * - DIRECT (1:1): ends the call for both participants (`POST /end`).
 * - GROUP: leaves the call (`POST /leave`), ending it only if last.
 */
export function minimisedEndAction(callScope: CallScope): CallLeaveTarget {
  return callScope === 'DIRECT' ? 'end' : 'leave';
}

/** Computes the exposed status from session, ring, connection, and ended state. */
export function deriveCallStatus(input: {
  hasSession: boolean;
  sessionCallStatus?: CallDto['status'];
  connectionStatus: CallConnectionStatus;
  hasIncoming: boolean;
  hasEnded: boolean;
}): CallSessionStatus {
  if (input.hasSession) {
    if (input.connectionStatus === 'connecting') return 'connecting';
    if (input.connectionStatus === 'reconnecting') return 'active';
    if (input.sessionCallStatus === 'RINGING') return 'ringing-out';
    return 'active';
  }
  if (input.hasIncoming) return 'ringing-in';
  if (input.hasEnded) return 'ended';
  return 'idle';
}

/**
 * Auto-minimises when navigating to a different route while in full view.
 * Staying on `/calls/:callId` for the active call keeps the chosen mode.
 */
export function shouldAutoMinimise(input: {
  prevPath: string | null;
  nextPath: string;
  activeCallId: string | null;
  viewMode: CallViewMode;
}): boolean {
  if (!input.activeCallId || input.viewMode !== 'full') return false;
  if (input.prevPath === null || input.prevPath === input.nextPath) return false;
  return input.nextPath !== callPath(input.activeCallId);
}

export function shouldEndOnLogout(
  prevAuthenticated: boolean,
  nextAuthenticated: boolean,
  activeCallId: string | null,
): boolean {
  return prevAuthenticated && !nextAuthenticated && Boolean(activeCallId);
}

/**
 * Builds a synchronous `fetch(..., { keepalive: true })` request for `pagehide` or logout.
 * `navigator.sendBeacon` cannot attach `Authorization: Bearer`, which APISIX forward-auth requires.
 */
export function buildKeepaliveLeaveRequest(
  apiBaseUrl: string,
  callId: string,
  accessToken: string | null,
  action: CallLeaveTarget = 'leave',
): { url: string; init: RequestInit } | null {
  if (!callId || !accessToken) return null;
  const root = resolveCallsApiRoot(apiBaseUrl);
  const url = `${root}/calls/${encodeURIComponent(callId)}/${action}`;
  return {
    url,
    init: {
      method: 'POST',
      keepalive: true,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  };
}

/**
 * Guard that guarantees a single leave/end/disconnect execution per call id, even when
 * button clicks, room disconnect events, logout, and pagehide race each other.
 */
export class CallExitGuard {
  private readonly exited = new Set<string>();

  /** Returns true the first time a call exits; false for all subsequent attempts. */
  claim(callId: string): boolean {
    if (!callId || this.exited.has(callId)) return false;
    this.exited.add(callId);
    return true;
  }

  has(callId: string): boolean {
    return this.exited.has(callId);
  }

  reset(callId: string): void {
    this.exited.delete(callId);
  }
}

export function resolveCallBackTarget(input: {
  groupId: string | null;
  conversationId: string | null;
}): { backUrl: string; backLabel: string } {
  if (input.groupId) {
    return {
      backUrl: `/groups/${encodeURIComponent(input.groupId)}`,
      backLabel: 'Back to group',
    };
  }
  if (input.conversationId) {
    return {
      backUrl: `/chats/${encodeURIComponent(input.conversationId)}`,
      backLabel: 'Back to chat',
    };
  }
  return { backUrl: '/calls', backLabel: 'Back to calls' };
}

/* ---------- Minimised video floating window geometry ---------- */

export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface PipSize {
  width: number;
  height: number;
}

export interface PipInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PipPosition {
  x: number;
  y: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export function pipSizeForViewport(viewportWidth: number): PipSize {
  if (viewportWidth <= PIP_PHONE_BREAKPOINT) {
    const width = Math.min(160, Math.max(120, Math.floor(viewportWidth - 24)));
    const height = Math.round((width / 160) * 220);
    return { width, height };
  }
  return { width: 240, height: 160 };
}

export function pipInsetsForViewport(viewportWidth: number, safeAreaBottom = 0, safeAreaTop = 0): PipInsets {
  if (viewportWidth <= PIP_PHONE_BREAKPOINT) {
    return {
      top: 12 + safeAreaTop,
      right: 12,
      bottom: PIP_BOTTOM_CLEARANCE + safeAreaBottom,
      left: 12,
    };
  }
  return {
    top: 16 + safeAreaTop,
    right: 20,
    bottom: PIP_BOTTOM_CLEARANCE + safeAreaBottom,
    left: 20,
  };
}

export function clampPipPosition(
  pos: PipPosition,
  size: PipSize,
  viewport: ViewportSize,
  insets: PipInsets,
): PipPosition {
  const maxX = Math.max(insets.left, viewport.width - size.width - insets.right);
  const maxY = Math.max(insets.top, viewport.height - size.height - insets.bottom);
  return {
    x: Math.min(maxX, Math.max(insets.left, pos.x)),
    y: Math.min(maxY, Math.max(insets.top, pos.y)),
  };
}

export function cornerPosition(
  corner: PipCorner,
  size: PipSize,
  viewport: ViewportSize,
  insets: PipInsets,
): PipPosition {
  const rightX = Math.max(insets.left, viewport.width - size.width - insets.right);
  const bottomY = Math.max(insets.top, viewport.height - size.height - insets.bottom);
  switch (corner) {
    case 'top-left':
      return { x: insets.left, y: insets.top };
    case 'top-right':
      return { x: rightX, y: insets.top };
    case 'bottom-left':
      return { x: insets.left, y: bottomY };
    case 'bottom-right':
      return { x: rightX, y: bottomY };
  }
}

/** CSS transform (origin top left) that shrinks a screen-sized box onto the small window. */
export function pipAwayTransform(position: PipPosition, size: PipSize, viewport: ViewportSize): string {
  const scaleX = size.width / Math.max(1, viewport.width);
  const scaleY = size.height / Math.max(1, viewport.height);
  return `translate(${position.x}px, ${position.y}px) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
}

export function nearestPipCorner(
  pos: PipPosition,
  size: PipSize,
  viewport: ViewportSize,
  insets: PipInsets,
): PipCorner {
  const centerX = pos.x + size.width / 2;
  const centerY = pos.y + size.height / 2;
  const corners: PipCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
  let best: PipCorner = 'bottom-right';
  let bestDist = Number.POSITIVE_INFINITY;
  for (const corner of corners) {
    const target = cornerPosition(corner, size, viewport, insets);
    const dx = centerX - (target.x + size.width / 2);
    const dy = centerY - (target.y + size.height / 2);
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = corner;
    }
  }
  return best;
}
