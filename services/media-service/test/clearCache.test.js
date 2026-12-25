import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

describe('DELETE /api/v1/media/cache', () => {
  let server;
  let url;

  before(async () => {
    server = http.createServer(createApp({ rulesService: {} }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}/api/v1/media/cache`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  it('tells the browser to drop its cache, and only that', async () => {
    const response = await fetch(url, {
      method: 'DELETE',
      headers: { 'X-User-Id': '33333333-3333-3333-3333-333333333333', 'X-User-Role': 'USER' },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('clear-site-data'), '"cache"');
  });

  it('needs a signed-in user', async () => {
    const response = await fetch(url, { method: 'DELETE' });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('clear-site-data'), null);
  });
});
