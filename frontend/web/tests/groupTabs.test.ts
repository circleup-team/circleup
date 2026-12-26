import assert from 'node:assert/strict';
import test from 'node:test';
import { tabAfterRouteChange } from '../src/features/groups/groupTabs.ts';

test('going to the chat route opens Chat from any tab', () => {
  assert.equal(tabAfterRouteChange('chat', 'overview'), 'chat');
  assert.equal(tabAfterRouteChange('chat', 'expenses'), 'chat');
});

test('going to the group route closes Chat but keeps another tab the user picked', () => {
  assert.equal(tabAfterRouteChange('overview', 'chat'), 'overview');
  assert.equal(tabAfterRouteChange('overview', 'expenses'), 'expenses');
});
