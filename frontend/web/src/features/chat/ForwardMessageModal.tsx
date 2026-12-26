import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, EmptyState, Modal, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { GroupDto } from '../groups/types.ts';
import type { ChatMessageDto } from './types.ts';

export interface ForwardMessageModalProps {
  message: ChatMessageDto | null;
  sourceGroupId: string;
  onClose: () => void;
  onForward: (message: ChatMessageDto, targetGroupId: string) => Promise<void>;
  /** Optional list for tests or preloaded shells. */
  groups?: readonly GroupDto[];
}

function ForwardPicker({
  message,
  sourceGroupId,
  onClose,
  onForward,
  providedGroups,
}: {
  message: ChatMessageDto;
  sourceGroupId: string;
  onClose: () => void;
  onForward: (message: ChatMessageDto, targetGroupId: string) => Promise<void>;
  providedGroups?: readonly GroupDto[];
}) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const groupsClient = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [loadedGroups, setLoadedGroups] = useState<GroupDto[]>([]);
  const [loading, setLoading] = useState(providedGroups === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (providedGroups !== undefined) return;
    let cancelled = false;
    groupsClient
      .listGroups({ page: 0, size: 50, sortBy: 'name', sortDir: 'asc' })
      .then((res) => {
        if (cancelled) return;
        setLoadedGroups(res.content);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Unable to load your groups.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groupsClient, providedGroups]);

  const candidates = (providedGroups ?? loadedGroups).filter((group) => group.id !== sourceGroupId);

  async function pick(targetGroupId: string) {
    setSubmittingId(targetGroupId);
    setSubmitError(null);
    try {
      await onForward(message, targetGroupId);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to forward message.');
      setSubmittingId(null);
    }
  }

  return (
    <div className="cu-forward-picker">
      <div className="cu-forward-preview">
        <span className="cu-forward-preview-label">Message</span>
        <p className="cu-forward-preview-body">{message.body}</p>
      </div>

      {submitError && (
        <Alert tone="danger" title="Forward failed" onDismiss={() => setSubmitError(null)}>
          {submitError}
        </Alert>
      )}

      {loading && <Spinner size="sm" label="Loading groups..." />}

      {loadError && (
        <Alert tone="danger" title="Could not load groups">
          {loadError}
        </Alert>
      )}

      {!loading && !loadError && candidates.length === 0 && (
        <EmptyState
          title="No other groups"
          description="Join or create another group to forward messages there."
        />
      )}

      {!loading && !loadError && candidates.length > 0 && (
        <div className="cu-forward-list" role="list" aria-label="Target groups">
          {candidates.map((group) => (
            <button
              key={group.id}
              type="button"
              role="listitem"
              className="cu-forward-group-row"
              disabled={submittingId !== null}
              onClick={() => void pick(group.id)}
            >
              <span className="cu-forward-group-name">{group.name}</span>
              <span className="cu-forward-group-meta">
                {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="cu-poll-form-actions">
        <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={submittingId !== null}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function ForwardMessageModal({
  message,
  sourceGroupId,
  onClose,
  onForward,
  groups,
}: ForwardMessageModalProps) {
  return (
    <Modal open={message !== null} onClose={onClose} title="Forward message" size="sm">
      {message && (
        <ForwardPicker
          message={message}
          sourceGroupId={sourceGroupId}
          onClose={onClose}
          onForward={onForward}
          providedGroups={groups}
        />
      )}
    </Modal>
  );
}
