import type { ContactDto } from '../groups/types.ts';

/** Filters contacts case-insensitively by display name or shared group name. */
export function filterContacts(contacts: readonly ContactDto[], query: string): ContactDto[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...contacts];
  return contacts.filter(
    (contact) =>
      contact.displayName.toLowerCase().includes(needle) ||
      (contact.primarySharedGroupName ?? '').toLowerCase().includes(needle),
  );
}

/** Formats the subtitle line under a contact's name. */
export function sharedGroupSubtitle(contact: Pick<ContactDto, 'sharedGroupCount' | 'primarySharedGroupName'>): string {
  const count = contact.sharedGroupCount;
  if (count === 0) return 'Friend';
  const noun = count === 1 ? 'shared group' : 'shared groups';
  return `${count} ${noun} · ${contact.primarySharedGroupName}`;
}
