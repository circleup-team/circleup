import { useMemo } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { EventFormModal } from '../events/EventFormModal.tsx';
import { useEventsClient } from '../events/useEventsClient.ts';
import { createExpensesClient } from '../expenses/expensesClient.ts';
import { AddExpenseModal, SettleUpModal, type ExpenseMember } from '../expenses/GroupExpensesPanel.tsx';
import type { ChatForm } from './chatFormItems.ts';

export interface ChatFormsProps {
  form: ChatForm | null;
  /** The group or direct conversation. */
  groupId: string;
  members: readonly ExpenseMember[];
  onChange: (form: ChatForm | null) => void;
}

/** The forms open over the chat, so the card they make is seen as soon as they close. */
export function ChatForms({ form, groupId, members, onChange }: ChatFormsProps) {
  const { authorizedFetch } = useAuth();
  const expenses = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const events = useEventsClient();
  const close = () => onChange(null);

  switch (form?.kind) {
    case 'expense':
      return <AddExpenseModal client={expenses} members={members} onClose={close} onSaved={() => undefined} />;
    case 'event':
      return (
        <EventFormModal open quiet mode="create" client={events} groupId={groupId} onClose={close} onSaved={() => undefined} />
      );
    case 'payment':
      return (
        <SettleUpModal
          groupId={groupId}
          members={members}
          settleWith={form.settleWith}
          onClose={close}
          onAddExpense={() => onChange({ kind: 'expense' })}
        />
      );
    default:
      return null;
  }
}
