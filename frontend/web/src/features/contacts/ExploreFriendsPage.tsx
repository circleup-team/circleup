import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Icon,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { GroupFormModal } from '../groups/GroupFormModal.tsx';
import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import './exploreFriends.css';
import { BRAND_NAME } from '../../shared/brand.ts';

export type FriendSearchMode = 'email' | 'phone';

export interface FoundFriendProfile {
  id: string;
  name: string;
  avatarUrl: string | null;
  region: string;
  orgId: string | null;
  status: string;
}

export interface SentInviteSummary {
  groupId: string;
  groupName: string;
  friendName: string;
  token: string;
}

export interface ExploreFriendsViewProps {
  mode: FriendSearchMode;
  query: string;
  searching: boolean;
  error: string | null;
  result: FoundFriendProfile | null;
  currentUserId?: string | null;
  isNewUserEmptyState?: boolean;
  inviteGroupName?: string;
  sendingInvite?: boolean;
  inviteError?: string | null;
  sentInvite?: SentInviteSummary | null;
  onModeChange: (mode: FriendSearchMode) => void;
  onQueryChange: (query: string) => void;
  onInviteGroupNameChange?: (name: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSendInvite?: () => void;
  onOpenSentGroup?: (groupId: string) => void;
  onCreateGroup?: () => void;
  onOpenInvites?: () => void;
  resultAction?: ReactNode;
}

function MailIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m3.5 7 8.5 6 8.5-6" />
    </svg>
  );
}

function AvatarCluster() {
  return (
    <div className="cu-explore-avatars" aria-hidden="true">
      <svg className="cu-explore-rays" width="44" height="22" viewBox="0 0 44 22" fill="none">
        <path d="M12 18 7 8M22 15V3M32 18l5-10" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      </svg>

      <span className="cu-explore-avatar-ring cu-explore-avatar-side cu-explore-avatar-left">
        <svg viewBox="0 0 80 80">
          <rect width="80" height="80" fill="#e8eef7" />
          <circle cx="40" cy="34" r="14" fill="#f7c8a5" />
          <path d="M26 30c0-10 6-16 14-16s14 6 14 16c-4-5-9-7-14-7s-10 2-14 7Z" fill="#3a2f2a" />
          <circle cx="35" cy="34" r="1.8" fill="#2b2625" />
          <circle cx="45" cy="34" r="1.8" fill="#2b2625" />
          <path d="M36 40c2 2 6 2 8 0" stroke="#9e6248" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <path d="M18 80c2-17 11-24 22-24s20 7 22 24Z" fill="#38bdf8" />
        </svg>
      </span>

      <span className="cu-explore-avatar-ring cu-explore-avatar-center">
        <svg viewBox="0 0 100 100">
          <rect width="100" height="100" fill="#eaf0fb" />
          <path d="M27 42c0-18 10-28 23-28s23 10 23 28v22H27V42Z" fill="#2d2926" />
          <circle cx="50" cy="44" r="18" fill="#fbd2b4" />
          <path d="M33 40c4-10 11-15 19-15 7 0 13 4 16 13-6-5-13-6-21-4-5 1-10 3-14 6Z" fill="#2d2926" />
          <circle cx="43.5" cy="43" r="2.2" fill="#2b2625" />
          <circle cx="56.5" cy="43" r="2.2" fill="#2b2625" />
          <circle cx="38" cy="49" r="3" fill="#f49f9b" opacity="0.55" />
          <circle cx="62" cy="49" r="3" fill="#f49f9b" opacity="0.55" />
          <path d="M44 51c3.5 3.5 8.5 3.5 12 0" stroke="#9e6248" strokeWidth="2.1" strokeLinecap="round" fill="none" />
          <path d="M20 100c3-22 15-31 30-31s27 9 30 31Z" fill="#fbbf24" />
        </svg>
      </span>

      <span className="cu-explore-avatar-ring cu-explore-avatar-side cu-explore-avatar-right">
        <svg viewBox="0 0 80 80">
          <rect width="80" height="80" fill="#f4eef7" />
          <path d="M21 38c0-13 8-22 19-22s19 9 19 22v18H21V38Z" fill="#2f2a2a" />
          <circle cx="40" cy="36" r="14" fill="#f8cfb0" />
          <circle cx="35" cy="36" r="1.8" fill="#2b2625" />
          <circle cx="45" cy="36" r="1.8" fill="#2b2625" />
          <path d="M36 42c2 2 6 2 8 0" stroke="#9e6248" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <path d="M18 80c2-17 11-24 22-24s20 7 22 24Z" fill="#f472b6" />
        </svg>
      </span>
    </div>
  );
}

/** Open full-canvas "Explore your friends, create your first group." screen using CircleUp's active theme. */
export function ExploreFriendsView({
  mode,
  query,
  searching,
  error,
  result,
  currentUserId,
  inviteGroupName = '',
  sendingInvite = false,
  inviteError = null,
  sentInvite = null,
  onModeChange,
  onQueryChange,
  onInviteGroupNameChange,
  onSubmit,
  onSendInvite,
  onOpenSentGroup,
  onCreateGroup,
  onOpenInvites,
  resultAction,
}: ExploreFriendsViewProps) {
  const isSelf = Boolean(result && currentUserId && result.id === currentUserId);

  return (
    <section className="cu-explore-page" aria-labelledby="cu-explore-heading">
      <div className="cu-explore-stack">
        <AvatarCluster />

        <div className="cu-explore-hero">
          <h1 id="cu-explore-heading" className="cu-explore-title">
            Explore your friends, create your first group.
          </h1>
          <p className="cu-explore-subtitle">
            Search by email or phone number to send a group invite request.
          </p>
        </div>

        <form className="cu-explore-search" onSubmit={onSubmit}>
          <div className="cu-explore-modes" role="tablist" aria-label="Search friends by">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'email'}
              className={mode === 'email' ? 'cu-explore-mode cu-explore-mode-active' : 'cu-explore-mode'}
              onClick={() => onModeChange('email')}
            >
              <MailIcon />
              <span>Email</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'phone'}
              className={mode === 'phone' ? 'cu-explore-mode cu-explore-mode-active' : 'cu-explore-mode'}
              onClick={() => onModeChange('phone')}
            >
              <Icon name="phone" size={17} />
              <span>Phone Number</span>
            </button>
          </div>

          <div className="cu-explore-field">
            <span className="cu-explore-field-icon">
              {mode === 'email' ? <MailIcon /> : <Icon name="phone" size={18} />}
            </span>
            <label htmlFor="cu-explore-input" className="cu-sr-only">
              {mode === 'email' ? "Friend's email" : "Friend's phone number"}
            </label>
            <input
              id="cu-explore-input"
              className="cu-explore-input"
              type={mode === 'email' ? 'email' : 'tel'}
              placeholder={mode === 'email' ? "Enter friend's email" : "Enter friend's phone number"}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              autoComplete="off"
            />
          </div>

          <button
            type="submit"
            className="cu-explore-submit"
            disabled={searching || !query.trim()}
          >
            <Icon name="search" size={18} />
            <span>{searching ? 'Searching…' : 'Search Friend'}</span>
          </button>
        </form>

        {error && (
          <div className="cu-explore-feedback">
            <Alert tone="danger" title="Friend not found">
              {error}
            </Alert>
          </div>
        )}

        {result && (
          <div className="cu-explore-result-wrap">
            <div className="cu-explore-result" role="status">
              <Avatar id={result.id} name={result.name} photo={result.avatarUrl ?? undefined} size={48} />
              <div className="cu-explore-result-info">
                <strong>{result.name}</strong>
                <span className="cu-explore-result-meta">
                  <span>{result.region}</span>
                  {result.status && (
                    <Badge tone={result.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {result.status}
                    </Badge>
                  )}
                </span>
              </div>
              {isSelf ? (
                <span className="cu-explore-self-note">That&apos;s you</span>
              ) : resultAction !== undefined ? (
                resultAction
              ) : onSendInvite && !sentInvite ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={sendingInvite}
                  disabled={sendingInvite}
                  onClick={onSendInvite}
                >
                  <Icon name="send" size={14} />
                  <span>Send Invite</span>
                </Button>
              ) : null}
            </div>

            {!isSelf && !sentInvite && onInviteGroupNameChange && (
              <div className="cu-explore-invite-box">
                <label htmlFor="cu-explore-group-name" className="cu-explore-invite-label">
                  Group name for this invite
                </label>
                <input
                  id="cu-explore-group-name"
                  className="cu-explore-invite-input"
                  type="text"
                  maxLength={80}
                  value={inviteGroupName}
                  onChange={(event) => onInviteGroupNameChange(event.target.value)}
                  placeholder="Enter a group name"
                />
              </div>
            )}

            {inviteError && (
              <div className="cu-explore-feedback">
                <Alert tone="danger" title="Could not send invite">
                  {inviteError}
                </Alert>
              </div>
            )}

            {sentInvite && (
              <div className="cu-explore-feedback">
                <Alert
                  tone="success"
                  title={`Invite request sent to ${sentInvite.friendName}`}
                  actions={
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const link = `${window.location.origin}/invites/${encodeURIComponent(sentInvite.token)}`;
                          void navigator.clipboard?.writeText(link).catch(() => undefined);
                        }}
                      >
                        Copy invite link
                      </Button>
                      {onOpenSentGroup && (
                        <Button variant="secondary" size="sm" onClick={() => onOpenSentGroup(sentInvite.groupId)}>
                          Open group
                        </Button>
                      )}
                    </div>
                  }
                >
                  Once they accept in <strong>Invites</strong>, you&apos;ll both be in{' '}
                  <strong>{sentInvite.groupName}</strong> together.
                </Alert>
              </div>
            )}
          </div>
        )}

        {(onCreateGroup || onOpenInvites) && (
          <div className="cu-explore-actions">
            {onCreateGroup && (
              <Button variant="secondary" size="sm" onClick={onCreateGroup}>
                New group
              </Button>
            )}
            {onOpenInvites && (
              <Button variant="ghost" size="sm" onClick={onOpenInvites}>
                Join via invite
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export interface ExploreFriendsPageProps {
  onNavigate: (path: string) => void;
  onOpenGroup?: (groupId: string) => void;
  onOpenInvites?: () => void;
  isNewUserEmptyState?: boolean;
}

/**
 * Authenticated page for discovering friends by email ID or phone number via `/api/v1/users/search`
 * and sending them a group invite request (creating the group first if needed).
 */
export function ExploreFriendsPage({
  onNavigate,
  onOpenGroup,
  onOpenInvites,
  isNewUserEmptyState = false,
}: ExploreFriendsPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const groupsClient = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [mode, setMode] = useState<FriendSearchMode>('email');
  const [query, setQuery] = useState('');
  const [searchedContact, setSearchedContact] = useState<{ mode: FriendSearchMode; value: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FoundFriendProfile | null>(null);
  const [inviteGroupName, setInviteGroupName] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [sentInvite, setSentInvite] = useState<SentInviteSummary | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setError(mode === 'email' ? 'Enter an email ID to search.' : 'Enter a phone number to search.');
      setResult(null);
      return;
    }

    const paramKey = mode === 'email' ? 'email' : 'phone';
    const paramValue = mode === 'phone' ? trimmed.replace(/[\s()-]+/g, '') : trimmed;
    setSearching(true);
    setError(null);
    setResult(null);
    setInviteError(null);
    setSentInvite(null);
    setSearchedContact(null);
    try {
      const response = await authorizedFetch(`/users/search?${paramKey}=${encodeURIComponent(paramValue)}`);
      if (response.status === 404) {
        setError(
          mode === 'email'
            ? `No ${BRAND_NAME} account found for "${trimmed}".`
            : `No ${BRAND_NAME} account found for "${trimmed}". Include the country code (e.g. +91…).`,
        );
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message || 'Unable to search for that user right now.');
        return;
      }
      const profile = (await response.json()) as FoundFriendProfile;
      setResult(profile);
      setSearchedContact({ mode, value: paramValue });
      const myFirst = (user?.name || 'My').trim().split(/\s+/)[0] || 'My';
      const friendFirst = profile.name.trim().split(/\s+/)[0] || profile.name;
      setInviteGroupName(`${myFirst} & ${friendFirst}`);
    } catch {
      setError(`Could not reach ${BRAND_NAME} to search right now. Please try again.`);
    } finally {
      setSearching(false);
    }
  }

  async function handleSendInvite() {
    if (!result || !searchedContact || sendingInvite) return;
    const groupName = inviteGroupName.trim() || `${user?.name || 'Friends'} & ${result.name}`;
    setSendingInvite(true);
    setInviteError(null);
    try {
      const group = await groupsClient.createGroup({ name: groupName });
      const invite = await groupsClient.createInvite(group.id, {
        channel: searchedContact.mode === 'email' ? 'EMAIL' : 'PHONE',
        contact: searchedContact.value,
        inviteeUserId: result.id,
      });
      emitGroupListEvent({ type: 'groups-changed' });
      setSentInvite({
        groupId: group.id,
        groupName: group.name,
        friendName: result.name,
        token: invite.token,
      });
    } catch (err) {
      setInviteError(formatApiErrorMessage(err, 'Unable to send the invite request. Please try again.'));
    } finally {
      setSendingInvite(false);
    }
  }

  return (
    <>
      <ExploreFriendsView
        mode={mode}
        query={query}
        searching={searching}
        error={error}
        result={result}
        currentUserId={user?.id ?? null}
        isNewUserEmptyState={isNewUserEmptyState}
        inviteGroupName={inviteGroupName}
        sendingInvite={sendingInvite}
        inviteError={inviteError}
        sentInvite={sentInvite}
        onModeChange={(next) => {
          setMode(next);
          setQuery('');
          setError(null);
          setResult(null);
          setInviteError(null);
          setSentInvite(null);
          setSearchedContact(null);
        }}
        onQueryChange={setQuery}
        onInviteGroupNameChange={setInviteGroupName}
        onSubmit={(event) => void handleSubmit(event)}
        onSendInvite={() => void handleSendInvite()}
        onOpenSentGroup={(groupId) => {
          if (onOpenGroup) onOpenGroup(groupId);
          else onNavigate(`/groups/${encodeURIComponent(groupId)}/chat`);
        }}
        onCreateGroup={() => setCreateOpen(true)}
        onOpenInvites={onOpenInvites ?? (() => onNavigate('/invites'))}
      />

      <GroupFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={groupsClient}
        mode="create"
        onSaved={(created) => {
          emitGroupListEvent({ type: 'groups-changed' });
          if (onOpenGroup) onOpenGroup(created.id);
          else onNavigate(`/groups/${encodeURIComponent(created.id)}/chat`);
        }}
      />
    </>
  );
}
