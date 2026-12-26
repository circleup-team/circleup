import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import {
  CallsApiError,
  type ActiveCallDto,
  type CallDetailsDto,
  type CallDto,
  type CallHistoryResponse,
  type CallType,
  type JoinCallRequest,
  type JoinCallResponse,
  type ParticipantDto,
  type UpdateMediaRequest,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

/**
 * Call Service lives under {@code /api/v1} on APISIX ({@code infra/apisix/routes/call.yaml}).
 * Accepts an {@code apiBaseUrl} with or without the {@code /api/v1} suffix.
 */
export function resolveCallsApiRoot(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.trim().replace(/\/+$/, '');
  const origin = trimmed.replace(/\/api\/v1$/i, '');
  return `${origin}/api/v1`;
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.ok) {
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  let payload: ApiErrorPayload | null = null;
  try {
    payload = (await response.json()) as ApiErrorPayload;
  } catch {
    payload = null;
  }

  throw new CallsApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? (response.statusText || 'ERROR'),
    message: payload?.message || fallbackMessage,
    path: payload?.path,
    fieldErrors: payload?.fieldErrors,
  });
}

export interface CallsClient {
  /**
   * Starts a group call and rings the other members (FR-CALL-01, FR-CALL-02), or only
   * {@code memberIds}. 409 if one is open.
   */
  startCall(groupId: string, type: CallType, memberIds?: readonly string[] | null): Promise<CallDto>;
  /** Rings people who are not in the call, or everyone who is not; answers with who was rung. */
  ringCall(callId: string, userIds?: readonly string[] | null): Promise<string[]>;
  /** Starts a 1:1 personal call with {@code targetUserId}. 409 if one is already open. */
  startDirectCall(targetUserId: string, type: CallType, conversationId?: string | null): Promise<CallDto>;
  /** The group's ringing or active call, or {@code null} when it has none (204). */
  getActiveCall(groupId: string): Promise<ActiveCallDto | null>;
  /** Any open 1:1 call between the caller and {@code targetUserId}, or {@code null} (204). */
  getActiveDirectCall(targetUserId: string): Promise<ActiveCallDto | null>;
  getCall(callId: string): Promise<CallDetailsDto>;
  /** The user's own calls, newest first; {@code before} is the last call of the previous page. */
  listHistory(before?: string): Promise<CallHistoryResponse>;
  /** Joins the call and returns the LiveKit address and room token (FR-CALL-03). */
  joinCall(callId: string, request?: JoinCallRequest): Promise<JoinCallResponse>;
  declineCall(callId: string): Promise<CallDto>;
  /** {@code keepalive} lets the request outlive the page (tab closed mid-call). */
  leaveCall(callId: string, options?: { keepalive?: boolean }): Promise<CallDto>;
  endCall(callId: string): Promise<CallDto>;
  updateMedia(callId: string, request: UpdateMediaRequest): Promise<ParticipantDto>;
}

export function createCallsClient(authorizedFetch: AuthorizedFetch, apiBaseUrl: string): CallsClient {
  const root = resolveCallsApiRoot(apiBaseUrl);
  const callUrl = (callId: string, suffix = '') => `${root}/calls/${encodeURIComponent(callId)}${suffix}`;

  return {
    async startCall(groupId, type, memberIds) {
      const response = await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/calls`, {
        method: 'POST',
        body: JSON.stringify(memberIds ? { type, memberIds } : { type }),
      });
      return parseJsonOrThrow<CallDto>(response, 'Unable to start the call.');
    },

    async ringCall(callId, userIds) {
      const response = await authorizedFetch(callUrl(callId, '/ring'), {
        method: 'POST',
        body: JSON.stringify(userIds ? { userIds } : {}),
      });
      const { rungUserIds } = await parseJsonOrThrow<{ rungUserIds: string[] }>(response, 'Unable to ring them.');
      return rungUserIds;
    },

    async startDirectCall(targetUserId, type, conversationId) {
      const body = conversationId ? { targetUserId, type, conversationId } : { targetUserId, type };
      const response = await authorizedFetch(`${root}/calls/direct`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return parseJsonOrThrow<CallDto>(response, 'Unable to start the call.');
    },

    async getActiveCall(groupId) {
      const response = await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/calls/active`);
      if (response.status === 204) {
        return null;
      }
      return parseJsonOrThrow<ActiveCallDto>(response, 'Unable to check for an active call.');
    },

    async getActiveDirectCall(targetUserId) {
      const response = await authorizedFetch(
        `${root}/calls/direct/${encodeURIComponent(targetUserId)}/active`,
      );
      if (response.status === 204) {
        return null;
      }
      return parseJsonOrThrow<ActiveCallDto>(response, 'Unable to check for an active call.');
    },

    async getCall(callId) {
      const response = await authorizedFetch(callUrl(callId));
      return parseJsonOrThrow<CallDetailsDto>(response, 'Unable to load the call.');
    },

    async listHistory(before) {
      const query = before ? `?before=${encodeURIComponent(before)}` : '';
      const response = await authorizedFetch(`${root}/calls/history${query}`);
      return parseJsonOrThrow<CallHistoryResponse>(response, 'Unable to load your calls.');
    },

    async joinCall(callId, request = {}) {
      const body: JoinCallRequest = {};
      if (request.muted !== undefined) body.muted = request.muted;
      if (request.videoOn !== undefined) body.videoOn = request.videoOn;
      const response = await authorizedFetch(callUrl(callId, '/join'), {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return parseJsonOrThrow<JoinCallResponse>(response, 'Unable to join the call.');
    },

    async declineCall(callId) {
      const response = await authorizedFetch(callUrl(callId, '/decline'), { method: 'POST' });
      return parseJsonOrThrow<CallDto>(response, 'Unable to decline the call.');
    },

    async leaveCall(callId, options) {
      const response = await authorizedFetch(callUrl(callId, '/leave'), {
        method: 'POST',
        ...(options?.keepalive ? { keepalive: true } : {}),
      });
      return parseJsonOrThrow<CallDto>(response, 'Unable to leave the call.');
    },

    async endCall(callId) {
      const response = await authorizedFetch(callUrl(callId, '/end'), { method: 'POST' });
      return parseJsonOrThrow<CallDto>(response, 'Unable to end the call.');
    },

    async updateMedia(callId, request) {
      const body: UpdateMediaRequest = {};
      if (request.muted !== undefined) body.muted = request.muted;
      if (request.videoOn !== undefined) body.videoOn = request.videoOn;
      const response = await authorizedFetch(callUrl(callId, '/media'), {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      return parseJsonOrThrow<ParticipantDto>(response, 'Unable to update microphone or camera.');
    },
  };
}
