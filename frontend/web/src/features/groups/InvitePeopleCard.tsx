import { useState } from 'react';
import { Button, Card, useToast } from '../../components/ui/index.ts';
import type { GroupsClient } from './groupsClient.ts';
import type { InviteDto } from './types.ts';
import { buildInviteShareUrl, formatApiErrorMessage, usableInviteLink } from './validation.ts';
import './groups.css';

const LINK_HOURS = 168;

export interface InvitePeopleCardProps {
  client: Pick<GroupsClient, 'createInvite'>;
  groupId: string;
  invites: readonly InviteDto[];
  onCreated: (invite: InviteDto) => void;
  onAddMembers: () => void;
}

/** At the top of a chat without messages: how to bring the others in. */
export function InvitePeopleCard({ client, groupId, invites, onCreated, onAddMembers }: InvitePeopleCardProps) {
  const { showNotice } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Shown when the browser does not let us copy. */
  const [manualLink, setManualLink] = useState<string | null>(null);

  async function copyLink() {
    setBusy(true);
    setError(null);
    setManualLink(null);
    try {
      let invite = usableInviteLink(invites);
      if (!invite) {
        invite = await client.createInvite(groupId, { channel: 'LINK', expiresInHours: LINK_HOURS });
        onCreated(invite);
      }
      const link = buildInviteShareUrl(invite.token);
      try {
        await navigator.clipboard.writeText(link);
        showNotice('Link copied');
      } catch {
        setManualLink(link);
      }
    } catch (err) {
      setError(formatApiErrorMessage(err, 'Could not create an invite link.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Invite people" subtitle="Share a link, or add people yourself." padding="sm" className="cu-invite-card">
      <div className="cu-groups-actions">
        <Button size="lg" loading={busy} onClick={() => void copyLink()}>
          Copy link
        </Button>
        <Button size="lg" variant="secondary" onClick={onAddMembers}>
          Add members
        </Button>
      </div>
      {manualLink && (
        <div className="cu-invite-card-note">
          <p>Copy this link:</p>
          <p className="cu-groups-mono">{manualLink}</p>
        </div>
      )}
      {error && (
        <p className="cu-field-error cu-invite-card-note" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}
