import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isFlagOn } from '../src/shared/flags/index.ts';
import { resolveTheme } from '../src/shared/theme/theme.ts';

test('system theme follows the device; an explicit choice wins', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
});

test('a feature is on only when its flag is exactly true', () => {
  assert.equal(isFlagOn('FEATURE_READ_TICKS', { FEATURE_READ_TICKS: 'true' }), true);
  assert.equal(isFlagOn('FEATURE_READ_TICKS', { FEATURE_READ_TICKS: 'false' }), false);
  assert.equal(isFlagOn('FEATURE_READ_TICKS', {}), false);
});

test('every flag the app knows is in config/feature-flags.env', () => {
  const source = readFileSync(new URL('../src/shared/flags/index.ts', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../../../config/feature-flags.env', import.meta.url), 'utf8');
  const known = [...source.matchAll(/'((?:FEATURE|SOON)_[A-Z_]+)'/g)].map((match) => match[1]);
  assert.ok(known.length >= 17);
  for (const flag of known) assert.match(config, new RegExp(`^${flag}=(true|false)$`, 'm'));
});
