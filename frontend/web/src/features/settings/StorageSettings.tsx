import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { clearCachedMedia, GroupAvatar } from '../../shared/photos/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatBytes } from '../media/formatBytes.ts';
import { createMediaClient } from '../media/mediaClient.ts';
import type { StorageUsageDto } from '../media/types.ts';
import { useAllGroups } from './useAllGroups.ts';

const PARALLEL = 6;

/** What each group's photos and files take, and the copies this browser keeps. */
export function StorageSettings() {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const { groups, error } = useAllGroups(client);
  const [usage, setUsage] = useState<ReadonlyMap<string, StorageUsageDto | null>>(new Map());
  const [cache, setCache] = useState<'kept' | 'clearing' | 'cleared' | 'failed'>('kept');

  useEffect(() => {
    if (!groups) return undefined;
    const media = createMediaClient(authorizedFetch, apiBaseUrl);
    let cancelled = false;
    const queue = groups.map((group) => group.id);
    const work = async () => {
      for (let id = queue.shift(); id && !cancelled; id = queue.shift()) {
        const groupId = id;
        const used = await media.getStorageUsage(groupId).catch(() => null);
        if (!cancelled) setUsage((all) => new Map(all).set(groupId, used));
      }
    };
    void Promise.all(Array.from({ length: PARALLEL }, work));
    return () => {
      cancelled = true;
    };
  }, [groups, authorizedFetch, apiBaseUrl]);

  const bytes = (groupId: string) => usage.get(groupId)?.totalBytes ?? 0;
  const loading = !error && (!groups || usage.size < groups.length);
  const total = [...usage.values()].reduce((sum, used) => sum + (used?.totalBytes ?? 0), 0);
  // Biggest first, once all are known: rows should not jump while they load.
  const rows = loading ? (groups ?? []) : [...(groups ?? [])].sort((a, b) => bytes(b.id) - bytes(a.id));

  return (
    <>
      <section className="cu-settings-group">
        <div className="cu-settings-choice">
          <span>
            Cached media
            <small role="status">
              {cache === 'cleared'
                ? 'Cleared. Photos are loaded again when you open them.'
                : cache === 'failed'
                  ? 'Could not clear it. Try again.'
                  : 'Photos and files this browser keeps for a day so they open faster'}
            </small>
          </span>
          <Button
            variant="secondary"
            size="sm"
            loading={cache === 'clearing'}
            disabled={cache === 'cleared'}
            onClick={() => {
              setCache('clearing');
              clearCachedMedia(authorizedFetch).then(
                () => setCache('cleared'),
                () => setCache('failed'),
              );
            }}
          >
            Clear
          </Button>
        </div>
      </section>
      <section className="cu-settings-group" aria-label="Storage used by each group">
        <h2 className="cu-settings-heading cu-settings-heading-row">
          Storage used by groups {!loading && <span>{formatBytes(total)}</span>}
        </h2>
        {error && <Alert tone="danger">{error}</Alert>}
        {loading && <Spinner size="sm" label="Adding up..." />}
        {groups?.length === 0 && <p className="cu-settings-note">You are not in a group yet.</p>}
        <ul className="cu-settings-storage">
          {rows.map((group) => {
            const used = usage.get(group.id);
            return (
              <li key={group.id}>
                <GroupAvatar id={group.id} name={group.name} avatarUrl={group.avatarUrl} size={36} />
                <span className="cu-settings-storage-name">{group.name}</span>
                <span className="cu-settings-item-value">
                  {used ? formatBytes(used.totalBytes) : used === null ? 'not available' : '…'}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
