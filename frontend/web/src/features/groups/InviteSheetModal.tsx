import { useState, type FormEvent } from 'react';
import { Alert, Button, Input, Modal, useToast } from '../../components/ui/index.ts';
import type { GroupsClient } from './groupsClient.ts';
import type { InviteChannel, InviteDto } from './types.ts';
import {
  buildInviteShareUrl,
  formatApiErrorMessage,
  inviteReadyText,
  isThisComputerOnly,
  validateInviteForm,
  type InviteFormField,
} from './validation.ts';
import './groups.css';
import { BRAND_NAME } from '../../shared/brand.ts';
import { clockOptions } from '../../shared/preferences/index.ts';

export interface InviteSheetModalProps {
  open: boolean;
  onClose: () => void;
  client: GroupsClient;
  groupId: string;
  groupName: string;
  onCreated: (invite: InviteDto) => void;
}

const CHANNELS: readonly { id: InviteChannel; label: string }[] = [
  { id: 'LINK', label: 'Shareable Link' },
  { id: 'EMAIL', label: 'Email' },
  { id: 'PHONE', label: 'Phone' },
];

interface InviteSheetModalBodyProps {
  onClose: () => void;
  client: GroupsClient;
  groupId: string;
  groupName: string;
  onCreated: (invite: InviteDto) => void;
}

function InviteSheetModalBody({
  onClose,
  client,
  groupId,
  groupName,
  onCreated,
}: InviteSheetModalBodyProps) {
  const { showToast } = useToast();
  const [channel, setChannel] = useState<InviteChannel>('LINK');
  const [contact, setContact] = useState('');
  const [expiresInHours, setExpiresInHours] = useState('168');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<InviteFormField, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<InviteDto | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text); // Not there at all on a page without HTTPS.
      setCopied(true);
      showToast({ tone: 'success', title: 'Invite link copied', message: 'Ready to share.' });
    } catch {
      showToast({
        tone: 'warning',
        title: 'Copy manually',
        message: 'The browser did not allow copying. Select the link and copy it.',
      });
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    setCopied(false);

    const parsedHours = expiresInHours.trim() ? Number(expiresInHours.trim()) : undefined;
    const payload = {
      channel,
      contact: channel === 'LINK' ? undefined : contact,
      expiresInHours: parsedHours,
    };

    const validation = validateInviteForm(payload);
    if (!validation.isValid) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const invite = await client.createInvite(groupId, payload);
      setCreatedInvite(invite);
      onCreated(invite);
      showToast({
        tone: 'success',
        title: 'Invite created',
        message: `Invite created via ${invite.channel}.`,
      });
    } catch (err) {
      setSubmitError(formatApiErrorMessage(err, 'Unable to create invite.'));
    } finally {
      setSubmitting(false);
    }
  }

  const shareUrl = createdInvite ? buildInviteShareUrl(createdInvite.token) : '';

  return (
    <Modal
      open
      onClose={onClose}
      title="Invite members"
      subtitle={`Create an invite for ${groupName}.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            {createdInvite ? 'Done' : 'Cancel'}
          </Button>
          {!createdInvite && (
            <Button type="submit" form="cu-invite-form" loading={submitting}>
              Generate invite
            </Button>
          )}
        </>
      }
    >
      <div className="cu-groups-stack">
        {submitError && (
          <Alert tone="danger" title="Could not create invite">
            {submitError}
          </Alert>
        )}

        {createdInvite ? (
          <div className="cu-groups-stack">
            <Alert tone="success" title="Invite ready to share">
              {inviteReadyText(channel)} Expires {new Date(createdInvite.expiresAt).toLocaleString(undefined, clockOptions())}.
            </Alert>
            {isThisComputerOnly(window.location.hostname) && (
              <Alert tone="warning" title="This link opens on this computer only">
                You opened {BRAND_NAME} at {window.location.hostname}. To invite someone on another device, open {BRAND_NAME}{' '}
                at its network or public address and create the invite there.
              </Alert>
            )}
            <div className="cu-groups-link-box">
              <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                <div className="cu-field-label">Invite URL</div>
                <div className="cu-groups-mono">{shareUrl}</div>
              </div>
              <Button variant="primary" size="sm" onClick={() => void handleCopy(shareUrl)}>
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            </div>
          </div>
        ) : (
          <form id="cu-invite-form" className="cu-groups-form" onSubmit={handleSubmit} noValidate>
            <div className="cu-field">
              <span className="cu-field-label">Invite method</span>
              <div className="cu-groups-channel-row">
                {CHANNELS.map((item) => (
                  <Button
                    key={item.id}
                    variant={channel === item.id ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => {
                      setChannel(item.id);
                      setFieldErrors({});
                    }}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
            </div>

            {channel !== 'LINK' && (
              <Input
                label={channel === 'EMAIL' ? 'Invitee email' : 'Invitee phone number'}
                placeholder={channel === 'EMAIL' ? 'friend@example.com' : '+15552345678'}
                value={contact}
                error={fieldErrors.contact}
                onChange={(e) => setContact(e.target.value)}
              />
            )}

            <Input
              label="Expires in (hours)"
              type="number"
              min={1}
              max={8760}
              hint="Defaults to 168 hours (7 days)."
              value={expiresInHours}
              error={fieldErrors.expiresInHours}
              onChange={(e) => setExpiresInHours(e.target.value)}
            />
          </form>
        )}
      </div>
    </Modal>
  );
}

export function InviteSheetModal({
  open,
  onClose,
  client,
  groupId,
  groupName,
  onCreated,
}: InviteSheetModalProps) {
  if (!open) {
    return null;
  }
  return (
    <InviteSheetModalBody
      key={groupId}
      onClose={onClose}
      client={client}
      groupId={groupId}
      groupName={groupName}
      onCreated={onCreated}
    />
  );
}
