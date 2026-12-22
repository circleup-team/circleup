import http from 'k6/http';
import ws from 'k6/ws';
import { Counter, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';

// One isolated synthetic group, 500 existing LIVE sessions and a distinct observer.
const owners = new SharedArray('owners', () => JSON.parse(open(__ENV.OWNERS_FILE)));
const base = __ENV.BASE || 'https://localhost:9443';
const latency = new Trend('position_delivery_ms', true);
const received = new Counter('received_positions');
const accepted = new Counter('accepted_positions');
export const options = {
  scenarios: {
    observe: { executor: 'shared-iterations', vus: 1, iterations: 1, exec: 'observe', maxDuration: '60s' },
    send: { executor: 'per-vu-iterations', vus: 500, iterations: 1, exec: 'send', startTime: '10s', maxDuration: '40s' },
  },
  thresholds: {
    position_delivery_ms: ['p(95)<3000'],
    accepted_positions: ['count==500'],
    received_positions: ['count==500'],
  },
};

export function observe() {
  const pending = new Set(owners.map(o => o.shareId));
  received.add(0);
  ws.connect(base.replace('https:', 'wss:') + '/ws/location?groupId=' + __ENV.GROUP_ID, {
    headers: { Origin: __ENV.ORIGIN || 'https://localhost:5173',
      'Sec-WebSocket-Protocol': 'bearer, ' + __ENV.VIEWER_TOKEN },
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
  const owner = owners[exec.scenario.iterationInTest];
  const url = base + '/api/v1/location/shares/' + owner.shareId + '/position';
  const headers = { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' };
  const result = http.put(url, JSON.stringify({ lat: 1.25, lng: (Date.now() % 100000) / 1000 }), { headers });
  accepted.add(result.status === 200 && result.json('accepted') === true ? 1 : 0);
}
