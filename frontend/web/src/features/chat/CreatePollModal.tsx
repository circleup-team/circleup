import { useState, type FormEvent } from 'react';
import { Alert, Button, Icon, Input, Modal } from '../../components/ui/index.ts';
import type { CreatePollRequest } from './types.ts';

export interface CreatePollModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (request: CreatePollRequest) => Promise<void>;
}

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 10;
const MAX_QUESTION_LENGTH = 280;
const MAX_OPTION_LENGTH = 160;

interface PollFormProps {
  onClose: () => void;
  onSubmit: (request: CreatePollRequest) => Promise<void>;
}

function CreatePollForm({ onClose, onSubmit }: PollFormProps) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedQuestion = question.trim();
  const trimmedOptions = options.map((opt) => opt.trim());
  const nonEmptyOptions = trimmedOptions.filter(Boolean);
  const valid =
    trimmedQuestion.length > 0 &&
    trimmedQuestion.length <= MAX_QUESTION_LENGTH &&
    options.length >= MIN_OPTIONS &&
    trimmedOptions.every((opt) => opt.length > 0 && opt.length <= MAX_OPTION_LENGTH);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!trimmedQuestion) {
      setError('Enter a poll question.');
      return;
    }
    if (trimmedOptions.some((opt) => opt.length === 0) || nonEmptyOptions.length < MIN_OPTIONS) {
      setError('Fill in at least 2 non-empty options.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        question: trimmedQuestion,
        options: trimmedOptions,
        allowMultiple,
        clientMessageId: crypto.randomUUID(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create poll.');
      setSubmitting(false);
    }
  }

  return (
    <form className="cu-poll-form" onSubmit={(event) => void handleSubmit(event)}>
      {error && (
        <Alert tone="danger" title="Cannot create poll" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <Input
        label="Question"
        placeholder="Ask the group..."
        maxLength={MAX_QUESTION_LENGTH}
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        required
      />

      <div className="cu-poll-options-section">
        <span className="cu-poll-section-label">Options</span>
        <div className="cu-poll-options-list">
          {options.map((value, index) => (
            <div key={index} className="cu-poll-option-input-row">
              <Input
                label={`Option ${index + 1}`}
                placeholder={`Option ${index + 1}`}
                maxLength={MAX_OPTION_LENGTH}
                value={value}
                onChange={(event) => {
                  const next = [...options];
                  next[index] = event.target.value;
                  setOptions(next);
                }}
              />
              {options.length > MIN_OPTIONS && (
                <button
                  type="button"
                  className="cu-icon-btn cu-poll-remove-option"
                  aria-label={`Remove option ${index + 1}`}
                  onClick={() => setOptions(options.filter((_, idx) => idx !== index))}
                >
                  <Icon name="close" size={18} />
                </button>
              )}
            </div>
          ))}
        </div>
        {options.length < MAX_OPTIONS && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setOptions([...options, ''])}
          >
            + Add option
          </Button>
        )}
      </div>

      <label className="cu-poll-multi-toggle">
        <input
          type="checkbox"
          checked={allowMultiple}
          onChange={(event) => setAllowMultiple(event.target.checked)}
        />
        <span>Allow multiple answers</span>
      </label>

      <div className="cu-poll-form-actions">
        <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" loading={submitting} disabled={!valid && !error}>
          Create poll
        </Button>
      </div>
    </form>
  );
}

export function CreatePollModal({ open, onClose, onSubmit }: CreatePollModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="Create poll" size="sm">
      {open && <CreatePollForm onClose={onClose} onSubmit={onSubmit} />}
    </Modal>
  );
}
