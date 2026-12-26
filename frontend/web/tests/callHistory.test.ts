import assert from 'node:assert/strict';
import test from 'node:test';
import { appendHistory, describeHistoryItem } from '../src/features/calls/callHistory.ts';
import { createCallsClient } from '../src/features/calls/callsClient.ts';
import type { CallDto, CallHistoryItemDto, CallOutcome } from '../src/features/calls/types.ts';

function item(outcome: CallOutcome, call: Partial<CallDto> = {}, answered = true): CallHistoryItemDto {
  return {
    call: {
      callId: 'c1',
      groupId: 'g1',
      type: 'VIDEO',
      status: 'ENDED',
      startedBy: 'u1',
      eventId: null,
      startedAt: '2026-12-22T10:00:00Z',
      endedAt: '2026-12-22T10:04:05Z',
      endReason: 'EVERYONE_LEFT',
      ...call,
    },
    outcome,
    answered,
  };
}

test('each call says what it was to the user', () => {
  assert.equal(describeHistoryItem(item('OUTGOING')).text, 'Outgoing video call · 4:05');
  assert.equal(describeHistoryItem(item('OUTGOING', {}, false)).text, 'Outgoing video call · No answer');
  assert.equal(describeHistoryItem(item('JOINED', { type: 'AUDIO' })).text, 'Incoming audio call · 4:05');
  assert.equal(describeHistoryItem(item('DECLINED')).text, 'Declined video call');
  assert.deepEqual(describeHistoryItem(item('MISSED', { type: 'AUDIO' })), {
    text: 'Missed audio call',
    missed: true,
    outgoing: false,
  });
  assert.equal(
    describeHistoryItem(item('WAITING', { status: 'RINGING', endedAt: null })).text,
    'Video call in progress',
  );
});

test('the history is read page by page and never lists a call twice', async () => {
  const urls: string[] = [];
  const client = createCallsClient(async (url) => {
    urls.push(url);
    return new Response(JSON.stringify({ items: [item('MISSED')], hasMore: false }), { status: 200 });
  }, 'https://localhost:9443/api/v1');

  const first = await client.listHistory();
  const next = await client.listHistory('c1');

  assert.deepEqual(urls, [
    'https://localhost:9443/api/v1/calls/history',
    'https://localhost:9443/api/v1/calls/history?before=c1',
  ]);
  assert.equal(appendHistory(first.items, next.items).length, 1);
  assert.equal(appendHistory(first.items, [item('JOINED', { callId: 'c2' })]).length, 2);
});
