import type { ApiErrorPayload } from '../../shared/auth/index.ts';

export type AdminSectionId = 'groups' | 'reports' | 'rules';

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
