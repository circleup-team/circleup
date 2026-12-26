import { useEffect, useMemo, useState } from 'react';
import { BrandLogo, Button, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createChatClient } from '../chat/chatClient.ts';
import { ExploreFriendsPage } from '../contacts/ExploreFriendsPage.tsx';
import { GroupFormModal } from './GroupFormModal.tsx';
import { emitGroupListEvent } from './groupListEvents.ts';
import { createGroupsClient } from './groupsClient.ts';

export interface GroupsListPageProps {
  onOpenGroup: (groupId: string) => void;
  onOpenInvites: () => void;
  onNavigate?: (path: string) => void;
  /** When true (on `/`), automatically opens the user's newest group/direct chat, matching the split-pane chat layout. */
  autoOpenNewest?: boolean;
}

/**
 * The right panel while no group is open; the groups themselves are in the left panel.
 * - On `/` after sign-in, opens the newest group/chat straight away if the user already has one.
 * - For a brand-new user with no groups or chats yet, shows the decorative "Explore your friends" page.
 */
export function GroupsListPage({
  onOpenGroup,
  onOpenInvites,
  onNavigate,
  autoOpenNewest = false,
}: GroupsListPageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const chatClient = useMemo(() => createChatClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [createOpen, setCreateOpen] = useState(false);
  const [status, setStatus] = useState<'loading' | 'empty' | 'has-chats'>('loading');

  const navigate = onNavigate ?? ((path: string) => {
    const match = /^\/groups\/([^/]+)/.exec(path);
    if (match?.[1]) onOpenGroup(decodeURIComponent(match[1]));
    else if (path === '/invites') onOpenInvites();
  });

  useEffect(() => {
    let cancelled = false;
    const directsPromise = isFlagOn('FEATURE_DIRECT_CHAT')
      ? chatClient.listDirectChats().catch(() => [])
      : Promise.resolve([]);

    Promise.all([
      client.listGroups({ page: 0, size: 1, sortBy: 'updatedAt', sortDir: 'desc' }),
      directsPromise,
    ])
      .then(([groupPage, directs]) => {
        if (cancelled) return;
        const firstGroup = groupPage.content[0];
        const firstDirect = directs[0];
        if (!firstGroup && !firstDirect) {
          setStatus('empty');
          return;
        }
        if (autoOpenNewest) {
          if (firstGroup) {
            onOpenGroup(firstGroup.id);
            return;
          }
          if (firstDirect && onNavigate) {
            onNavigate(`/chats/${encodeURIComponent(firstDirect.conversationId)}`);
            return;
          }
        }
        setStatus('has-chats');
      })
      .catch(() => {
        if (!cancelled) setStatus('has-chats');
      });
    return () => {
      cancelled = true;
    };
  }, [client, chatClient, autoOpenNewest, onOpenGroup, onNavigate]);

  if (status === 'loading') {
    return (
      <div className="cu-no-page">
        <Spinner size="md" label="Loading your chats..." />
      </div>
    );
  }

  if (status === 'empty') {
    return (
      <ExploreFriendsPage
        isNewUserEmptyState
        onNavigate={navigate}
        onOpenGroup={onOpenGroup}
        onOpenInvites={onOpenInvites}
      />
    );
  }

  return (
    <div className="cu-no-page">
      <BrandLogo size={96} />
      <p className="cu-no-page-pill">Select a chat to start messaging</p>
      <div className="cu-no-page-actions">
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          New group
        </Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/explore')}>
          Explore your friends
        </Button>
        <Button variant="secondary" size="sm" onClick={onOpenInvites}>
          Join via invite
        </Button>
      </div>
      <GroupFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={client}
        mode="create"
        onSaved={(created) => {
          emitGroupListEvent({ type: 'groups-changed' });
          onOpenGroup(created.id);
        }}
      />
    </div>
  );
}
