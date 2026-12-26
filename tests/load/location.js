import { sleep } from 'k6';
import http from 'k6/http';
import ws from 'k6/ws';
import { Counter, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { assertLocalBase } from './local-only.mjs';

// Use one viewer per group. The original single-group environment is also supported.
const owners = new SharedArray('owners', () => {
  const rows = JSON.parse(open(__ENV.OWNERS_FILE));
  if (rows.length !== 500 || rows.some(o => !o.token || !o.shareId) ||
      new Set(rows.map(o => o.shareId)).size !== 500 || new Set(rows.map(o => o.token)).size !== 500) {
    throw new Error('Expected 500 distinct LIVE shares and owner tokens');
  }
  return rows;
});
const viewers = new SharedArray('viewers', () => __ENV.VIEWERS_FILE
  ? JSON.parse(open(__ENV.VIEWERS_FILE))
  : [{ groupId: __ENV.GROUP_ID, token: __ENV.VIEWER_TOKEN }]);
const groupIds = new Set(viewers.map(v => v.groupId));
if (!viewers.length || viewers.some(v => !v.groupId || !v.token) || groupIds.size !== viewers.length ||
    (__ENV.VIEWERS_FILE && owners.some(o => !groupIds.has(o.groupId)))) {
  throw new Error('Provide one viewer per location group');
}
const spread = Number(__ENV.SPREAD_SECONDS || 0);
if (!Number.isFinite(spread) || spread < 0 || spread > 10) {
  throw new Error('SPREAD_SECONDS must be between zero and ten');
}
const base = __ENV.BASE || 'https://localhost:9443';
assertLocalBase(base, __ENV);
const latency = new Trend('position_delivery_ms', true);
const received = new Counter('received_positions');
const accepted = new Counter('accepted_positions');
export const options = {
  scenarios: {
    observe: { executor: 'per-vu-iterations', vus: viewers.length, iterations: 1, exec: 'observe', maxDuration: '60s' },
    send: { executor: 'per-vu-iterations', vus: 500, iterations: 1, exec: 'send', startTime: '10s', maxDuration: '40s' },
  },
  thresholds: {
    position_delivery_ms: ['p(95)<3000'],
    accepted_positions: ['count==500'],
    received_positions: ['count==500'],
  },
};

export function observe() {
  const viewer = viewers[exec.scenario.iterationInTest];
  const pending = new Set(owners.filter(o => !__ENV.VIEWERS_FILE || o.groupId === viewer.groupId)
    .map(o => o.shareId));
  received.add(0);
  ws.connect(base.replace(/^http/, 'ws') + '/ws/location?groupId=' + viewer.groupId, {
    headers: { Origin: __ENV.ORIGIN || 'https://localhost:5173',
      'Sec-WebSocket-Protocol': 'bearer, ' + viewer.token },
  }, socket => {
    socket.on('message', raw => {
      const now = Date.now();
      const event = JSON.parse(raw);
      if (event.type !== 'POSITION' || !pending.delete(event.shareId)) return;
      // Synthetic longitude encodes the same load generator's send time modulo 100 seconds.
      latency.add((now - Math.round(event.lng * 1000) + 100000) % 100000);
      received.add(1);
      if (!pending.size) socket.close();
    });
    socket.setTimeout(() => socket.close(), 55000);
  });
}

export function send() {
  if (spread) sleep(spread * exec.scenario.iterationInTest / owners.length);
  const owner = owners[exec.scenario.iterationInTest];
  const url = base + '/api/v1/location/shares/' + owner.shareId + '/position';
  const headers = { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' };
  const result = http.put(url, JSON.stringify({ lat: 1.25, lng: (Date.now() % 100000) / 1000 }), { headers });
  accepted.add(result.status === 200 && result.json('accepted') === true ? 1 : 0);
}
