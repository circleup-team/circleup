import { useState, type FormEvent } from 'react';
import { Button, Input } from '../../components/ui/index.ts';
import { parseContact } from './friendLogic.ts';
import { useFriendActions } from './useFriendActions.ts';

export interface AddFriendFormProps {
  onSent?: () => void;
}

/** Asks someone to be friends by their email address or phone number. */
export function AddFriendForm({ onSent }: AddFriendFormProps) {
  const actions = useFriendActions();
  const [contact, setContact] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = parseContact(contact);
    if ('problem' in parsed) {
      setProblem(parsed.problem);
      return;
    }
    if (await actions.add('form', parsed.target)) {
      setContact('');
      onSent?.();
    }
  }

  return (
    <form className="cu-friends-add" onSubmit={(event) => void submit(event)} noValidate>
      <Input
        label="Email or phone number"
        hint="Numbers without a country code are taken as +91."
        name="friend-contact"
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={255}
        value={contact}
        error={problem ?? actions.error ?? undefined}
        onChange={(event) => {
          setContact(event.target.value);
          setProblem(null);
          actions.clearError();
        }}
      />
      <Button type="submit" loading={actions.busy !== null}>
        Send request
      </Button>
    </form>
  );
}
