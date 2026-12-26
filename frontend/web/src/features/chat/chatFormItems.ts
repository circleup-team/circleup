import type { MenuItem } from '../../components/ui/index.ts';

/** A form of the paperclip menu. */
export type ChatForm = { kind: 'expense' | 'event' | 'payment' };

/** The paperclip's entries for what other services own. */
export function chatFormItems(open: (form: ChatForm) => void): MenuItem[] {
  return [
    { id: 'expense', label: 'Split expense', icon: 'receipt', onSelect: () => open({ kind: 'expense' }) },
    { id: 'event', label: 'Event', icon: 'calendar', onSelect: () => open({ kind: 'event' }) },
    { id: 'payment', label: 'Payment', icon: 'card', onSelect: () => open({ kind: 'payment' }) },
  ];
}
