import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import {
  AdminApiError,
  type AdminGroupDto,
  type ListAdminGroupsParams,
  type ListAdminReportsParams,
  type PagedResponseDto,
  type ReportDto,
  type ReportStatus,
  type RuleResponseDto,
  type RuleScope,
  type RuleSetDto,
  type UpdateRulesRequestDto,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

/**
 * Resolves the APISIX gateway root without any trailing {@code /api/v1} suffix.
 */
export function resolveAdminGatewayRoot(apiBaseUrl: string): string {
  return apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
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

  throw new AdminApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? response.statusText ?? 'ERROR',
    message: payload?.message || fallbackMessage,
    path: payload?.path,
    fieldErrors: payload?.fieldErrors,
  });
}

export function formatAdminApiError(err: unknown, fallback: string): string {
  if (err instanceof AdminApiError) {
    if (err.fieldErrors && err.fieldErrors.length > 0) {
      const details = err.fieldErrors.map((f) => `${f.field}: ${f.message}`).join('; ');
      return `${err.message} (${details})`;
    }
    return err.message;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export interface AdminClient {
  listGroups(params?: ListAdminGroupsParams): Promise<PagedResponseDto<AdminGroupDto>>;
  getGroup(groupId: string): Promise<AdminGroupDto>;
  freezeGroup(groupId: string, reason?: string): Promise<AdminGroupDto>;
  unfreezeGroup(groupId: string): Promise<AdminGroupDto>;
  deleteGroup(groupId: string): Promise<void>;
  listReports(params?: ListAdminReportsParams): Promise<PagedResponseDto<ReportDto>>;
  updateReportStatus(
    reportId: string,
    status: ReportStatus,
    resolutionNote?: string,
  ): Promise<ReportDto>;
  getRules(scope: RuleScope, scopeId?: string): Promise<RuleResponseDto>;
  updateRules(request: UpdateRulesRequestDto): Promise<RuleResponseDto>;
  getEffectiveRules(orgId?: string, regionId?: string): Promise<RuleSetDto>;
}

export function createAdminClient(
  authorizedFetch: AuthorizedFetch,
  apiBaseUrl: string,
): AdminClient {
  const root = resolveAdminGatewayRoot(apiBaseUrl);

  return {
    async listGroups(params = {}) {
      const searchParams = new URLSearchParams();
      if (params.page !== undefined) searchParams.set('page', String(params.page));
      if (params.size !== undefined) searchParams.set('size', String(params.size));
      if (params.sortBy) searchParams.set('sortBy', params.sortBy);
      if (params.sortDir) searchParams.set('sortDir', params.sortDir);
      if (params.search && params.search.trim()) searchParams.set('search', params.search.trim());
      if (params.frozen !== undefined) searchParams.set('frozen', String(params.frozen));
      const query = searchParams.toString();
      const response = await authorizedFetch(`${root}/api/v1/admin/groups${query ? `?${query}` : ''}`);
      return parseJsonOrThrow<PagedResponseDto<AdminGroupDto>>(
        response,
        'Unable to load admin groups.',
      );
    },

    async getGroup(groupId) {
      const response = await authorizedFetch(
        `${root}/api/v1/admin/groups/${encodeURIComponent(groupId)}`,
      );
      return parseJsonOrThrow<AdminGroupDto>(response, 'Unable to inspect group.');
    },

    async freezeGroup(groupId, reason) {
      const response = await authorizedFetch(
        `${root}/api/v1/admin/groups/${encodeURIComponent(groupId)}/freeze`,
        {
          method: 'PATCH',
          body: JSON.stringify(reason?.trim() ? { reason: reason.trim() } : {}),
        },
      );
      return parseJsonOrThrow<AdminGroupDto>(response, 'Unable to freeze group.');
    },

    async unfreezeGroup(groupId) {
      const response = await authorizedFetch(
        `${root}/api/v1/admin/groups/${encodeURIComponent(groupId)}/unfreeze`,
        { method: 'PATCH' },
      );
      return parseJsonOrThrow<AdminGroupDto>(response, 'Unable to unfreeze group.');
    },

    async deleteGroup(groupId) {
      const response = await authorizedFetch(
        `${root}/api/v1/admin/groups/${encodeURIComponent(groupId)}`,
        { method: 'DELETE' },
      );
      return parseJsonOrThrow<void>(response, 'Unable to delete group.');
    },

    async listReports(params = {}) {
      const searchParams = new URLSearchParams();
      if (params.page !== undefined) searchParams.set('page', String(params.page));
      if (params.size !== undefined) searchParams.set('size', String(params.size));
      if (params.status) searchParams.set('status', params.status);
      if (params.groupId && params.groupId.trim()) {
        searchParams.set('groupId', params.groupId.trim());
      }
      const query = searchParams.toString();
      const response = await authorizedFetch(`${root}/api/v1/admin/reports${query ? `?${query}` : ''}`);
      return parseJsonOrThrow<PagedResponseDto<ReportDto>>(
        response,
        'Unable to load moderation reports.',
      );
    },

    async updateReportStatus(reportId, status, resolutionNote) {
      const response = await authorizedFetch(
        `${root}/api/v1/admin/reports/${encodeURIComponent(reportId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status,
            ...(resolutionNote?.trim() ? { resolutionNote: resolutionNote.trim() } : {}),
          }),
        },
      );
      return parseJsonOrThrow<ReportDto>(response, 'Unable to update report status.');
    },

    async getRules(scope, scopeId) {
      const searchParams = new URLSearchParams({ scope });
      if (scope !== 'GLOBAL' && scopeId?.trim()) {
        searchParams.set('scopeId', scopeId.trim());
      }
      const response = await authorizedFetch(`${root}/api/admin/rules?${searchParams.toString()}`);
      return parseJsonOrThrow<RuleResponseDto>(response, 'Unable to load rules.');
    },

    async updateRules(request) {
      const response = await authorizedFetch(`${root}/api/admin/rules`, {
        method: 'PUT',
        body: JSON.stringify({
          scope: request.scope,
          ...(request.scope !== 'GLOBAL' && request.scopeId?.trim()
            ? { scopeId: request.scopeId.trim() }
            : {}),
          rules: request.rules,
        }),
      });
      return parseJsonOrThrow<RuleResponseDto>(response, 'Unable to save rules.');
    },

    async getEffectiveRules(orgId, regionId) {
      const searchParams = new URLSearchParams();
      if (orgId?.trim()) searchParams.set('orgId', orgId.trim());
      if (regionId?.trim()) searchParams.set('regionId', regionId.trim());
      const query = searchParams.toString();
      const response = await authorizedFetch(
        `${root}/api/rules/effective${query ? `?${query}` : ''}`,
      );
      return parseJsonOrThrow<RuleSetDto>(response, 'Unable to resolve effective rules.');
    },
  };
}
