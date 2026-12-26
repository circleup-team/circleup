import { useState } from 'react';
import { Button, Icon, Modal } from '../../components/ui/index.ts';
import { messagePreviewText, pinExpiryText } from './chatLogic.ts';
import type { ChatMessageDto, PinDuration } from './types.ts';

const DURATIONS: readonly { value: PinDuration; label: string }[] = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: 'always', label: 'Always' },
];

export interface PinDurationModalProps {
  message: ChatMessageDto | null;
  onClose: () => void;
  onPin: (message: ChatMessageDto, duration: PinDuration) => Promise<void>;
}

/** Asks how long a message stays pinned. Mount it anew (key) for every message. */
export function PinDurationModal({ message, onClose, onPin }: PinDurationModalProps) {
  const [duration, setDuration] = useState<PinDuration>('7d');
  const [busy, setBusy] = useState(false);
  if (!message) return null;

  async function pin() {
    setBusy(true);
    try {
      await onPin(message!, duration);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Choose how long your pin lasts"
      subtitle="You can unpin at any time."
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" loading={busy} onClick={() => void pin()}>
            Pin
          </Button>
        </>
      }
    >
      <div className="cu-pin-durations" role="radiogroup" aria-label="How long the pin lasts">
        {DURATIONS.map(({ value, label }) => (
          <label key={value} className="cu-pin-duration">
            <input
              type="radio"
              name="pin-duration"
              value={value}
              checked={duration === value}
              onChange={() => setDuration(value)}
            />
            {label}
          </label>
        ))}
      </div>
    </Modal>
  );
}

export interface PinnedListModalProps {
  open: boolean;
  messages: readonly ChatMessageDto[];
  senderName: (senderId: string | null) => string;
  canPin: boolean;
  now?: number;
  onClose: () => void;
  onOpen: (messageId: string) => void;
  onUnpin: (message: ChatMessageDto) => void;
}

/** Every pinned message of the chat and when its pin ends. */
export function PinnedListModal({
  open,
  messages,
  senderName,
  canPin,
  now,
  onClose,
  onOpen,
  onUnpin,
}: PinnedListModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="Pinned messages" size="sm">
      <ul className="cu-pinned-list">
        {messages.map((message) => (
          <li key={message.messageId}>
            <button
              type="button"
              className="cu-pinned-list-open"
              onClick={() => {
                onClose();
                onOpen(message.messageId);
              }}
            >
              <strong>{senderName(message.senderId)}</strong>
              <span>{messagePreviewText(message)}</span>
              <small>{pinExpiryText(message.pinnedUntil, now)}</small>
            </button>
            {canPin && (
              <button type="button" className="cu-icon-btn" aria-label="Unpin message" onClick={() => onUnpin(message)}>
                <Icon name="close" size={18} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {messages.length === 0 && <p className="cu-chat-hint">Nothing is pinned.</p>}
    </Modal>
  );
}
