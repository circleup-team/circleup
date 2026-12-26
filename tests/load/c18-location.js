import http from 'k6/http';
import { sleep } from 'k6';
import { validateFixtures } from './location-fixtures.mjs';
import ws from 'k6/ws';
import { Counter, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { assertLocalBase } from './local-only.mjs';

// One isolated synthetic group, 500 existing LIVE sessions and a distinct observer.
const owners = new SharedArray('owners', () =>
  validateFixtures(JSON.parse(open(__ENV.OWNERS_FILE)), __ENV.GROUP_ID, __ENV.VIEWER_TOKEN));
const base = __ENV.BASE || 'https://localhost:9443';
assertLocalBase(base, __ENV);
const latency = new Trend('position_delivery_ms', true);
const preconnect = __ENV.PRECONNECT === '1';
const connected = new Counter('observer_connected');
const received = new Counter('received_positions');
const accepted = new Counter('accepted_positions');
export const options = {
  scenarios: {
    observe: { executor: 'shared-iterations', vus: 1, iterations: 1, exec: 'observe', maxDuration: '60s' },
    send: { executor: 'per-vu-iterations', vus: 500, iterations: 1, exec: 'send', startTime: '10s', maxDuration: '40s' },
  },
  thresholds: {
    http_req_failed: ['rate==0'],
    position_delivery_ms: ['p(95)<3000'],
    observer_connected: ['count==1'],
    accepted_positions: ['count==500'],
    received_positions: ['count==500'],
  },
};

export function observe() {
  const pending = new Set(owners.map(o => o.shareId.toLowerCase()));
  received.add(0);
  connected.add(0);
  const response = ws.connect(base.replace('https:', 'wss:') + '/ws/location?groupId=' + __ENV.GROUP_ID, {
    headers: { Origin: __ENV.ORIGIN || 'https://localhost:5173',
      'Sec-WebSocket-Protocol': 'bearer, ' + __ENV.VIEWER_TOKEN },
  }, socket => {
    socket.on('message', raw => {
      const now = Date.now();
      const event = JSON.parse(raw);
      if (event.type !== 'POSITION' || event.groupId !== __ENV.GROUP_ID.toLowerCase() ||
          event.lat !== 1.25 || !Number.isFinite(event.lng) || !pending.delete(event.shareId)) return;
      // Synthetic longitude encodes the same load generator's send time modulo 100 seconds.
      latency.add((now - Math.round(event.lng * 1000) + 100000) % 100000);
      received.add(1);
      if (!pending.size) socket.close();
    });
    socket.setTimeout(() => socket.close(), 55000);
  });
  if (response && response.status === 101) connected.add(1);
}

export function send() {
  const owner = owners[exec.scenario.iterationInTest];
  const url = base + '/api/v1/location/shares/' + owner.shareId + '/position';
  const headers = { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' };
  if (preconnect) {
    // Establish all client connections first, then release all 500 PUTs together.
    sleep(exec.scenario.iterationInTest * 0.014);
    const warm = http.get(base + '/api/v1/location/shares/me', { headers, responseType: 'none' });
    const delay = exec.scenario.startTime + 10000 - Date.now();
    if (warm.status !== 200 || delay < 0) throw new Error('Client missed the burst readiness deadline');
    sleep(delay / 1000);
  }
  const result = http.put(url, JSON.stringify({ lat: 1.25, lng: (Date.now() % 100000) / 1000 }), { headers });
  accepted.add(result.status === 200 && result.json('accepted') === true ? 1 : 0);
}
