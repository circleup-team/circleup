import assert from 'node:assert/strict';
import test from 'node:test';
import { formatEventSchedule } from '../src/features/events/eventLogic.ts';
import { clockOptions, formatClock, timeFormat } from '../src/shared/preferences/index.ts';

const at = (hours: number, minutes: number) => new Date(2026, 11, 27, hours, minutes);

test('times are shown on a 24-hour or a 12-hour clock', (t) => {
  t.after(() => timeFormat.set('24h'));
  assert.deepEqual([at(0, 5), at(12, 0), at(18, 30)].map(formatClock), ['00:05', '12:00', '18:30']);
  assert.equal(at(0, 5).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...clockOptions() }), '00:05');

  timeFormat.set('12h');
  assert.deepEqual([at(0, 5), at(12, 0), at(18, 30)].map(formatClock), ['12:05 AM', '12:00 PM', '6:30 PM']);
  assert.match(at(18, 30).toLocaleString(undefined, clockOptions()), /6:30:00\sPM/i);
  assert.match(
    formatEventSchedule({ startsAt: '2026-12-27T18:00:00Z', endsAt: '2026-12-27T21:00:00Z' }, { timeZone: 'UTC' }),
    /0?6:00\s?pm.*0?9:00\s?pm/i,
  );
});
