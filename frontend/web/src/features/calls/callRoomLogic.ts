import { ConnectionState, DisconnectReason } from 'livekit-client';
import type { UpdateMediaRequest } from './types.ts';

/** What the call screen does after LiveKit disconnects. */
export type CallRoomDisconnect = 'room-closed' | 'removed' | 'client' | 'lost';

/** Maps LiveKit's disconnect reason to what the call screen does next. */
export function classifyDisconnect(reason?: DisconnectReason): CallRoomDisconnect {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return 'client';
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return 'room-closed';
    case DisconnectReason.PARTICIPANT_REMOVED:
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'removed';
    default:
      return 'lost';
  }
}

/** LiveKit first retries the signal alone, with the picture already frozen, and only then the whole connection. */
export function isReconnecting(state: ConnectionState): boolean {
  return state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting;
}

/** The fields that changed, or {@code null} when nothing did. */
export function diffMediaState(
  prev: { muted: boolean; videoOn: boolean },
  next: { muted: boolean; videoOn: boolean },
): UpdateMediaRequest | null {
  const request: UpdateMediaRequest = {};
  if (prev.muted !== next.muted) request.muted = next.muted;
  if (prev.videoOn !== next.videoOn) request.videoOn = next.videoOn;
  return Object.keys(request).length > 0 ? request : null;
}
