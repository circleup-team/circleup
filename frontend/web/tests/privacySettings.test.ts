import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { deviceName, isPhone } from '../src/features/settings/deviceName.ts';
import { createPrivacyClient, type SessionDto } from '../src/features/settings/privacyClient.ts';

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

test('a device is named by its browser and system', () => {
  assert.equal(deviceName(WINDOWS), 'Chrome on Windows');
  assert.equal(deviceName(`${WINDOWS} Edg/140.0.0.0`), 'Edge on Windows');
  assert.equal(deviceName(IPHONE), 'Safari on iPhone');
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'), 'Chrome on Android');
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'), 'Firefox on Mac');
  assert.equal(deviceName('curl/8.0'), 'Unknown device');
  assert.equal(deviceName(null), 'Unknown device');
  assert.equal(isPhone(IPHONE), true);
  assert.equal(isPhone(WINDOWS), false);
});

test('the privacy client uses the gateway paths and shows what the server says', async () => {
  const sent: string[] = [];
  let answer = () => new Response(null, { status: 204 });
  const client = createPrivacyClient(async (path, init) => {
    sent.push(`${init?.method ?? 'GET'} ${path} ${init?.body ?? ''}`.trim());
    return answer();
  });
  await client.endSession('a b');
  await client.endOtherSessions();
  await client.setLastSeen('NOBODY');
  answer = () => Response.json({ lastSeen: 'NOBODY' });
  assert.equal(await client.getLastSeen(), 'NOBODY');
  assert.deepEqual(sent, [
    'DELETE /users/me/sessions/a%20b', 'DELETE /users/me/sessions', 'PUT /chat/privacy {"lastSeen":"NOBODY"}', 'GET /chat/privacy',
  ]);
  answer = () => Response.json({ status: 404, error: 'NOT_FOUND', message: 'Session not found' }, { status: 404 });
  await assert.rejects(client.endSession('x'), /Session not found/);
});

test('this device comes first and has no sign out; others have', async () => {
  const vite: ViteDevServer = await createServer({
    server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true },
  });
  try {
    const { SessionList } = await vite.ssrLoadModule('/src/features/settings/ActiveSessions.tsx');
    const at = new Date().toISOString();
    const phone: SessionDto = { id: 'p', userAgent: IPHONE, createdAt: at, lastUsedAt: at, current: false };
    const laptop: SessionDto = { id: 'l', userAgent: WINDOWS, createdAt: at, lastUsedAt: at, current: true };
    const render = (sessions: SessionDto[]) => renderToStaticMarkup(React.createElement(SessionList, {
      sessions, ending: null, error: null, onEnd: () => undefined, onEndOthers: () => undefined,
    }));
    const both = render([phone, laptop]);
    assert.match(both, /Chrome on Windows[\s\S]*This device[\s\S]*Safari on iPhone[\s\S]*Active just now/);
    assert.match(both, /aria-label="Sign out Safari on iPhone"/);
    assert.doesNotMatch(both, /aria-label="Sign out Chrome on Windows"/);
    assert.match(both, /Sign out all other devices/);
    assert.doesNotMatch(render([laptop]), /Sign out/);
    assert.doesNotMatch(render([phone]), /all other devices/, 'it is not known which one is this');
  } finally {
    await vite.close();
  }
});
