import assert from 'node:assert/strict';
import test from 'node:test';
import { findInMessages, formatDayLabel, toMessageRows } from '../src/features/chat/chatDisplay.ts';
import type { ChatMessageDto } from '../src/features/chat/types.ts';

const NOW = new Date(2026, 11, 25, 12, 0);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
const message = (messageId: string, senderId: string | null, createdAt: string, body = messageId): ChatMessageDto => ({
  messageId, groupId: 'g', senderId, type: senderId ? 'TEXT' : 'SYSTEM', body, createdAt, deleted: false,
});

test('a day pill comes before the first message of each day', () => {
  const rows = toMessageRows([message('1', 'a', at(24, 9)), message('2', 'a', at(24, 10)), message('3', 'a', at(25, 9))], NOW);
  assert.deepEqual(rows.map((row) => row.dayLabel), ['Yesterday', null, 'Today']);
  assert.equal(formatDayLabel(at(3, 9), NOW), '3 December');
  assert.equal(formatDayLabel(new Date(2025, 11, 3).toISOString(), NOW), '3 December 2025');
});

test('messages in a row by one sender are joined, but not across a system line or a day', () => {
  const rows = toMessageRows(
    [message('1', 'a', at(24, 9)), message('2', 'a', at(24, 10)), message('3', null, at(24, 11)), message('4', 'a', at(24, 12)), message('5', 'a', at(25, 9))],
    NOW,
  );
  assert.deepEqual(rows.map((row) => [row.first, row.last]), [[true, false], [false, true], [true, true], [true, true], [true, true]]);
});

test('search finds loaded text in any case, newest first, never deleted or system messages', () => {
  const messages = [
    message('1', 'a', at(24, 9), 'The Beach house'),
    message('2', 'b', at(24, 10), 'beach at six'),
    { ...message('3', 'b', at(24, 11), 'beach'), deleted: true },
    message('4', null, at(24, 12), 'beach call started'),
  ];
  assert.deepEqual(findInMessages(messages, ' BEACH ').map((m) => m.messageId), ['2', '1']);
  assert.deepEqual(findInMessages(messages, '  '), []);
});
