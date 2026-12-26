import type { ApiErrorPayload } from '../../shared/auth/index.ts';

/** Whether a call carries video (Call Service {@code CallType}). */
export type CallType = 'AUDIO' | 'VIDEO';

/** Stage of a call (Call Service {@code CallStatus}). */
export type CallStatus = 'RINGING' | 'ACTIVE' | 'ENDED';

/** Why a call ended (Call Service {@code CallEndReason}). */
export type CallEndReason =
  | 'ENDED_BY_USER'
  | 'EVERYONE_LEFT'
  | 'EVERYONE_DECLINED'
  | 'ROOM_FAILED'
  | 'NO_ANSWER'
  | 'MAX_DURATION';

export type CallScope = 'GROUP' | 'DIRECT';

/** A call as returned by the Call Service REST API. */
export interface CallDto {
  callId: string;
  groupId: string | null;
  type: CallType;
  status: CallStatus;
  startedBy: string;
  eventId: string | null;
  startedAt: string;
  endedAt: string | null;
  endReason: CallEndReason | null;
  callScope?: CallScope;
  targetUserId?: string | null;
  conversationId?: string | null;
}

export interface StartDirectCallRequest {
  targetUserId: string;
  type: CallType;
  conversationId?: string | null;
}

/** {@code GET /api/v1/groups/{groupId}/calls/active}: the call plus who is in it now. */
export interface ActiveCallDto extends CallDto {
  participantIds: string[];
}

/** What a call was to the user whose history it is in (Call Service {@code CallOutcome}). */
export type CallOutcome = 'OUTGOING' | 'JOINED' | 'DECLINED' | 'MISSED' | 'WAITING';

export interface CallHistoryItemDto {
  call: CallDto;
  outcome: CallOutcome;
  /** Whether anyone but the caller joined. */
  answered: boolean;
}

/** {@code GET /api/v1/calls/history}: the user's calls, newest first. */
export interface CallHistoryResponse {
  items: CallHistoryItemDto[];
  hasMore: boolean;
}

/** Someone in a call, with their microphone and camera state (FR-CALL-07). */
export interface ParticipantDto {
  userId: string;
  joinedAt: string;
  muted: boolean;
  videoOn: boolean;
}

/** {@code GET /api/v1/calls/{callId}}. */
export interface CallDetailsDto {
  call: CallDto;
  participants: ParticipantDto[];
  /** Everyone who was rung, declined or left, and is not in the call now. */
  away?: AwayMemberDto[];
}

/** Someone who is not in the call: when they were last rung, declined and left. */
export interface AwayMemberDto {
  userId: string;
  rungAt: string | null;
  declinedAt: string | null;
  leftAt: string | null;
}

/** {@code POST /api/v1/calls/{callId}/join}: how the microphone and camera start out. */
export interface JoinCallRequest {
  muted?: boolean;
  videoOn?: boolean;
}

/** What the browser needs to connect to the call's LiveKit room (FR-CALL-03). */
export interface JoinCallResponse {
  call: CallDto;
  url: string;
  roomName: string;
  token: string;
  tokenExpiresAt: string;
  participant: ParticipantDto;
}

/** {@code PATCH /api/v1/calls/{callId}/media}. A field left out keeps its value. */
export interface UpdateMediaRequest {
  muted?: boolean;
  videoOn?: boolean;
}

/** Notification types Call Service sends through Group Service (NotifyGroup / NotifyUsers). */
export type CallNotificationType = 'CALL_RINGING' | 'CALL_ENDED' | 'CALL_DECLINED';

/** A ring delivered over {@code /ws/notifications} ({@code CALL_RINGING}). */
export interface IncomingCall {
  callId: string;
  groupId: string | null;
  callType: CallType;
  startedBy: string;
  eventId: string | null;
  callScope?: CallScope;
  targetUserId?: string | null;
  /** The ring's notification, marked read once it is answered or declined. */
  notificationId: string | null;
  title: string;
  message: string;
  /** Epoch ms the ring was sent (or received, when the send time is unknown). */
  receivedAt: number;
}

/** A call signal parsed from a notification payload. */
export type CallSignal =
  | { kind: 'ringing'; call: IncomingCall }
  | {
      kind: 'ended';
      callId: string;
      groupId: string | null;
      callScope?: CallScope;
      endReason: CallEndReason | null;
      message: string;
    }
  | {
      kind: 'declined';
      callId: string;
      groupId: string | null;
      callScope?: CallScope;
      userId: string | null;
      message: string;
    };

export class CallsApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly path?: string;
  readonly fieldErrors?: ApiErrorPayload['fieldErrors'];

  constructor(payload: ApiErrorPayload) {
    super(payload.message || 'Call request failed');
    this.name = 'CallsApiError';
    this.status = payload.status;
    this.error = payload.error;
    this.path = payload.path;
    this.fieldErrors = payload.fieldErrors;
  }
}
