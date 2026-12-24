import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { validateFixtures } from './location-fixtures.mjs';

const group = randomUUID();
const owners = Array.from({ length: 500 }, () => ({ shareId: randomUUID(), token: randomUUID() }));

test('TC-LOC-06 accepts 500 distinct shares and a separate observer', () => {
  assert.equal(validateFixtures(owners, group, 'viewer').length, 500);
});

test('TC-LOC-06 refuses invalid load fixtures before opening connections', () => {
  assert.throws(() => validateFixtures(owners.slice(1), group, 'viewer'), /500/);
  assert.throws(() => validateFixtures(owners, group, owners[0].token), /distinct/);
  assert.throws(() => validateFixtures(owners, 'invalid', 'viewer'), /GROUP_ID/);
  for (const override of [{ shareId: owners[1].shareId.toUpperCase() }, { token: owners[1].token },
    { shareId: 'bad' }, { token: '' }]) {
    assert.throws(() => validateFixtures([{ ...owners[0], ...override }, ...owners.slice(1)], group, 'viewer'));
  }
});
