import http from 'k6/http';
import { sleep } from 'k6';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';
import { assertLocalBase } from './local-only.mjs';

const count = Number(__ENV.CALLS || 500);
const ramp = Number(__ENV.RAMP_SECONDS || 0);
const hold = Number(__ENV.HOLD_SECONDS || 20);
if (!Number.isInteger(ramp) || ramp < 0 || !Number.isInteger(hold) || hold <= ramp) {
  throw new Error('Use whole seconds with HOLD_SECONDS > RAMP_SECONDS >= 0');
}
const base = __ENV.BASE || 'https://localhost:9443';
assertLocalBase(base, __ENV);
const groups = new SharedArray('call groups', () => {
  const rows = JSON.parse(open(__ENV.GROUPS_FILE));
  if (!Number.isInteger(count) || count < 1 || rows.length !== count ||
      new Set(rows.map(r => r.groupId)).size !== count ||
      rows.some(r => !r.groupId || !Array.isArray(r.tokens) || r.tokens.length !== 10 || r.tokens.some(t => !t)) ||
      new Set(rows.flatMap(r => r.tokens)).size !== count * 10) {
    throw new Error('Expected CALLS distinct groups with ten unique member tokens each');
  }
  return rows;
});

const started = new Counter('calls_started');
const joined = new Counter('joins_ok');
const viewed = new Counter('views_ok');
const ended = new Counter('calls_ended');
const latency = new Trend('join_ms', true);
export const options = {
  scenarios: { calls: { executor: 'per-vu-iterations', vus: count, iterations: 1, maxDuration: (ramp + hold + 100) + 's' } },
  batchPerHost: 10,
  systemTags: ['method', 'name', 'status', 'scenario', 'expected_response', 'error_code'],
  thresholds: {
    calls_started: ['count==' + count],
    joins_ok: ['count==' + count * 2],
    views_ok: ['count==' + count * 8],
    calls_ended: ['count==' + count],
    join_ms: ['max<2000'],
    http_req_failed: ['rate==0'],
  },
};

function params(token, name) {
  return { headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    tags: { name }, timeout: '15s', redirects: 0 };
}

function body(response) {
  try { return response.json() || {}; } catch (_) { return {}; }
}

export default function () {
  if (ramp) sleep(ramp * exec.scenario.iterationInTest / count);
  const { groupId, tokens } = groups[exec.scenario.iterationInTest];
  const start = http.post(base + '/api/v1/groups/' + groupId + '/calls',
    JSON.stringify({ type: 'AUDIO' }), params(tokens[0], 'start'));
  const id = body(start).callId;
  if (start.status !== 201 || !id) {
    started.add(0);
    return;
  }
  started.add(1);
  const url = base + '/api/v1/calls/' + id;
  try {
    const results = http.batch(tokens.map((token, i) => i < 2
      ? ['POST', url + '/join', '{"muted":true,"videoOn":false}', params(token, 'join')]
      : ['GET', url, null, params(token, 'view')]));
    results.forEach((res, i) => {
      const data = body(res);
      if (i < 2) {
        latency.add(res.timings.blocked + res.timings.duration);
        joined.add(res.status === 200 && data.token && data.roomName && data.url ? 1 : 0);
      } else {
        viewed.add(res.status === 200 && data.call && data.call.callId === id ? 1 : 0);
      }
    });
    sleep(hold);
  } finally {
    const end = http.post(url + '/end', null, params(tokens[0], 'end'));
    ended.add(end.status === 200 && body(end).endReason === 'ENDED_BY_USER' ? 1 : 0);
  }
}
