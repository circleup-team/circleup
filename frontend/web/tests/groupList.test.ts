import assert from 'node:assert/strict';
import test from 'node:test';
import { formatListTime, previewText, sortByActivity } from '../src/features/groups/groupPreviews.ts';
import type { ChatMessageDto } from '../src/features/chat/types.ts';
import type { GroupDto } from '../src/features/groups/types.ts';

const group = (id: string, updatedAt: string): GroupDto => ({
  id, name: id, ownerId: 'o', description: null, metadata: {}, memberCount: 1, createdAt: updatedAt, updatedAt,
});
const message = (createdAt: string, over: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  messageId: 'm', groupId: 'g', senderId: 'ravi', type: 'TEXT', body: 'Hello', createdAt, deleted: false, ...over,
});

test('groups are listed by their newest message; one without messages by its last edit', () => {
  const groups = [group('old', '2026-12-01T00:00:00Z'), group('edited', '2026-12-10T00:00:00Z'), group('quiet', '2026-12-05T00:00:00Z')];
  const sorted = sortByActivity(groups, {
    old: { unread: 2, last: message('2026-12-20T00:00:00Z') },
    quiet: { unread: 0, last: null },
  });
  assert.deepEqual(sorted.map((g) => g.id), ['old', 'edited', 'quiet']);
});

test('the list shows a time today, a weekday this week and a date before that', () => {
  const now = new Date(2026, 11, 25, 12, 0);
  assert.equal(formatListTime(new Date(2026, 11, 25, 9, 5).toISOString(), now), '09:05');
  assert.equal(formatListTime(new Date(2026, 11, 24, 23, 0).toISOString(), now), 'Thu');
  assert.equal(formatListTime(new Date(2026, 10, 3, 9, 0).toISOString(), now), '03.11.26');
  assert.equal(formatListTime('nonsense', now), '');
});

test('the preview line names your own messages and hides deleted text', () => {
  const at = '2026-12-20T00:00:00Z';
  assert.equal(previewText({ unread: 0, last: message(at) }, 'me'), 'Hello');
  assert.equal(previewText({ unread: 0, last: message(at, { senderId: 'me' }) }, 'me'), 'You: Hello');
  assert.equal(previewText({ unread: 0, last: message(at, { deleted: true, body: null }) }, 'me'), 'Message deleted');
  assert.equal(previewText({ unread: 0, last: null }, 'me'), 'No messages yet');
  assert.equal(previewText(undefined, 'me'), '');
});
