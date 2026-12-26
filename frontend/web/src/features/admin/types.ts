import type { ApiErrorPayload } from '../../shared/auth/index.ts';

export type AdminSectionId =
  | 'users'
  | 'auth-rules'
  | 'location-rules'
  | 'groups'
  | 'reports'
  | 'rules'
  | 'call-rules'
  | 'chat-rules'
  | 'event-rules'
  | 'expense-rules'
  | 'payment-rules'
  | 'media-rules'
  | 'calls';

export type ReportStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';

export type RuleScope = 'GLOBAL' | 'REGION' | 'ORG';

export interface PagedResponseDto<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
}

export interface AdminGroupDto {
  id: string;
  name: string;
  ownerId: string;
  description: string | null;
  metadata: Record<string, unknown>;
  memberCount: number;
  openReportCount: number;
  frozen: boolean;
  frozenAt: string | null;
  frozenReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReportDto {
  id: string;
  reporterId: string;
  groupId: string | null;
  targetUserId: string | null;
  reason: string;
  details: string | null;
  status: ReportStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RuleSetDto {
  minGroupSize: number | null;
  maxGroupSize: number | null;
  minAge: number | null;
  maxAge: number | null;
  maxImageMb: number | null;
  maxCallUsers: number | null;
}

export interface RuleResponseDto {
  id: string;
  scope: RuleScope;
  scopeId: string | null;
  rules: RuleSetDto;
  version: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateRulesRequestDto {
  scope: RuleScope;
  scopeId?: string;
  rules: RuleSetDto;
}

/** Fields every row of a per-service {@code rules} table has (Call and Events Service). */
export interface ServiceRuleRowBase {
  id: string;
  scope: RuleScope;
  scopeId: string;
  updatedBy: string | null;
  updatedAt: string;
}

/** R-CALL-1 to R-CALL-4 as stored at one scope; null means "inherit from the wider scope". */
export interface CallRuleValuesDto {
  callsEnabled: boolean | null;
  maxParticipants: number | null;
  maxDurationMinutes: number | null;
  videoAllowed: boolean | null;
  directCallsEnabled: boolean | null;
}

/** One row of {@code GET /api/v1/admin/call/rules}. */
export type CallRuleDto = ServiceRuleRowBase & CallRuleValuesDto;

/** R-CHAT-1 to R-CHAT-4 as stored at one scope; null means "inherit from the wider scope". */
export interface ChatRuleValuesDto {
  chatEnabled: boolean | null;
  maxMessageLength: number | null;
  maxMessagesPerMinute: number | null;
  directMessagesEnabled: boolean | null;
}

/** One row of {@code GET /api/v1/admin/chat/rules}. */
export type ChatRuleDto = ServiceRuleRowBase & ChatRuleValuesDto;

/** R-EVT-1 to R-EVT-3 as stored at one scope; null means "inherit from the wider scope". */
export interface EventRuleValuesDto {
  eventsEnabled: boolean | null;
  maxUpcomingEventsPerGroup: number | null;
  maxRemindersPerEvent: number | null;
}

/** One row of {@code GET /api/v1/admin/events/rules}. */
export type EventRuleDto = ServiceRuleRowBase & EventRuleValuesDto;

export interface ServiceRulesListDto<T> {
  items: T[];
  total: number;
}

export type AdminCallType = 'AUDIO' | 'VIDEO';
export type AdminCallStatus = 'RINGING' | 'ACTIVE';

/** One open call in {@code GET /api/v1/admin/calls/active}. */
export interface AdminCallDto {
  callId: string;
  groupId: string | null;
  type: AdminCallType;
  status: AdminCallStatus;
  startedBy: string;
  eventId: string | null;
  region: string;
  orgId: string | null;
  startedAt: string;
  participantIds: string[];
  callScope?: 'GROUP' | 'DIRECT';
  targetUserId?: string | null;
}

/** {@code total} counts every open call; it exceeds {@code items.length} when the list was cut. */
export interface AdminCallsResponseDto {
  items: AdminCallDto[];
  total: number;
}

export interface ListAdminGroupsParams {
  page?: number;
  size?: number;
  sortBy?: 'updatedAt' | 'createdAt' | 'name';
  sortDir?: 'asc' | 'desc';
  search?: string;
  frozen?: boolean;
}

export interface ListAdminReportsParams {
  page?: number;
  size?: number;
  status?: ReportStatus;
  groupId?: string;
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly path?: string;
  readonly fieldErrors?: ApiErrorPayload['fieldErrors'];

  constructor(payload: ApiErrorPayload) {
    super(payload.message || 'Admin request failed');
    this.name = 'AdminApiError';
    this.status = payload.status;
    this.error = payload.error;
    this.path = payload.path;
    this.fieldErrors = payload.fieldErrors;
  }
}

export interface MediaRuleValuesDto {
  mediaEnabled: boolean | null;
  maxFileSizeMb: number | null;
  maxAlbumsPerGroup: number | null;
  maxItemsPerAlbum: number | null;
}
export type MediaRuleDto = ServiceRuleRowBase & MediaRuleValuesDto;

export interface ExpenseRuleValuesDto {
  expensesEnabled: boolean | null;
  maxExpenseAmountCents: number | null;
  maxParticipantsPerExpense: number | null;
}
export type ExpenseRuleDto = ServiceRuleRowBase & ExpenseRuleValuesDto;
