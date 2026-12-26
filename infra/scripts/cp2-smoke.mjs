// T-04 Checkpoint CP2: every service talks to the others over real mTLS gRPC, and one admin
// rule per service changes what users can do. Everything goes through APISIX, like a user.
//
// Run from the repository root with the whole stack up (docs/cp2-checklist.md):
//   $env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
//   $env:GATEWAY_URL = "https://localhost:9443"
//   node infra/scripts/cp2-smoke.mjs
//
// The script needs `docker compose exec` for three things a user cannot do through the gateway:
// make an admin account (there is no admin sign-up), check rows that only a database shows
// (shares and media of a deleted group), and send forged identity headers from inside
// circleup-net. Rules are set for a new org each run, so other orgs are not affected, and at the
// end every service has exactly the rules it had before. Local stack only, unless
// ALLOW_SERVER_SMOKE=1 (docs/runbooks/deploy.md).
import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeTarget, stackCommands, withRulesRestored } from './stack-safety.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function buildRandomUser(label, orgId, { dateOfBirth = '2000-01-15' } = {}) {
  const tag = randomBytes(4).toString('hex');
  return {
    name: `CP2 ${label}`,
    email: `cp2-${label.toLowerCase()}-${tag}@example.com`,
    phone: `+919${randomInt(100000000, 999999999)}`,
    // Meets auth-service rules: 8+ chars and at least one number.
    password: `${randomBytes(8).toString('hex')}1`,
    dateOfBirth,
    region: 'IN',
    orgId,
  };
}

export async function sendJson(fetchImpl, url, { method = 'GET', token = null, body = null } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchImpl(url, { method, headers, body: body === null ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function describe(res) {
  const htmlTitle = /<title>([^<]*)<\/title>/i.exec(res.text || '')?.[1];
  const message = res.json?.message || res.json?.error || htmlTitle || res.text || 'no response body';
  return `HTTP ${res.status}: ${String(message).slice(0, 160)}`;
}

/** Status codes that mean "a rule or permission said no", not "broken" or "not routed". */
export function isRefusal(status) {
  return status >= 400 && status < 500 && ![401, 404, 405].includes(status);
}

function dockerRunner(composeArgs) {
  return (args, { input } = {}) =>
    execFileSync('docker', ['compose', ...composeArgs, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
}

export async function runCp2Flow({
  gatewayUrl = process.env.GATEWAY_URL || 'https://localhost:9443',
  postgresUser = process.env.POSTGRES_USER || 'circleup',
  fetchImpl = globalThis.fetch,
  docker = dockerRunner([]),
  log = console.log,
} = {}) {
  const base = gatewayUrl.replace(/\/+$/, '');
  const runTag = randomBytes(3).toString('hex');
  const org = `cp2-${runTag}`;
  const results = [];
  const api = (pathName, options) => sendJson(fetchImpl, `${base}${pathName}`, options);
  const sql = (db, query) => docker(['exec', '-T', 'postgres', 'psql', '-U', postgresUser, '-d', db, '-tAc', query]);

  // A check that must pass for later steps to make sense stops the run; the others are recorded.
  async function check(name, fn, { required = false } = {}) {
    try {
      const detail = await fn();
      results.push({ name, ok: true });
      log(`[PASS] ${name}${detail ? ` (${detail})` : ''}`);
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
      log(`[FAIL] ${name}: ${err.message}`);
      if (required) throw new Error(`stopped: "${name}" is needed by the steps after it`);
    }
  }
  const expect = (res, status, step = 'request') => {
    if (res.status !== status) throw new Error(`${step}: expected HTTP ${status}, got ${describe(res)}`);
    return res;
  };
  // `reason` must match the refusal message, so a request refused for another reason does not pass.
  const expectRefused = (res, step, reason) => {
    if (!isRefusal(res.status)) throw new Error(`${step}: expected a refusal (4xx), got ${describe(res)}`);
    if (reason && !reason.test(res.json?.message || res.text || '')) {
      throw new Error(`${step}: refused for another reason than ${reason}: ${describe(res)}`);
    }
    return describe(res);
  };

  const users = {};
  const tokens = {};
  const ids = {};
  const inFuture = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();

  log(`CP2 run ${runTag}: org ${org}, gateway ${base}`);

  // ---- Setup -------------------------------------------------------------------------------
  await check('setup: register owner A, member B, outsider C and admin X', async () => {
    for (const [key, label] of [['a', 'Owner'], ['b', 'Member'], ['c', 'Outsider'], ['x', 'Admin']]) {
      users[key] = buildRandomUser(label, org);
      const reg = expect(await api('/api/v1/auth/register', { method: 'POST', body: users[key] }), 201, `register ${label}`);
      users[key].id = reg.json.user.id;
      users[key].createdAt = reg.json.user.createdAt;
      tokens[key] = reg.json.accessToken;
    }
  }, { required: true });

  await check('setup: make X an ADMIN (auth_db) and log in again', async () => {
    sql('auth_db', `UPDATE users SET role = 'ADMIN' WHERE id = '${users.x.id}'`);
    const login = expect(
      await api('/api/v1/auth/login', { method: 'POST', body: { email: users.x.email, password: users.x.password } }),
      200,
      'admin login'
    );
    tokens.x = login.json.accessToken;
    expect(await api('/api/v1/admin/auth/rules', { token: tokens.x }), 200, 'admin-only GET /admin/auth/rules');
  }, { required: true });

  await check('setup: A creates a group, B joins with an invite', async () => {
    const group = expect(
      await api('/api/groups', { method: 'POST', token: tokens.a, body: { name: `CP2 ${runTag}`, description: 'Checkpoint CP2' } }),
      201,
      'create group'
    );
    ids.group = group.json.id;
    const invite = expect(
      await api(`/api/groups/${ids.group}/invites`, { method: 'POST', token: tokens.a, body: { channel: 'LINK' } }),
      201,
      'create invite'
    );
    expect(
      await api(`/api/invites/${invite.json.token}/accept`, {
        method: 'POST',
        token: tokens.b,
        body: { userAccountCreatedAt: users.b.createdAt },
      }),
      200,
      'B accepts'
    );
    return `group ${ids.group}`;
  }, { required: true });

  const g = () => ids.group;

  // ---- Part 1: real gRPC between services ----------------------------------------------------
  await check('gRPC call -> group (IsMember): member starts a call, outsider is refused', async () => {
    const call = expect(
      await api(`/api/v1/groups/${g()}/calls`, { method: 'POST', token: tokens.a, body: { type: 'AUDIO' } }),
      201,
      'A starts call'
    );
    const outsider = expect(
      await api(`/api/v1/groups/${g()}/calls`, { method: 'POST', token: tokens.c, body: { type: 'AUDIO' } }),
      403,
      'C starts call'
    );
    expect(await api(`/api/v1/calls/${call.json.callId}/end`, { method: 'POST', token: tokens.a }), 200, 'A ends call');
    return `outsider: ${describe(outsider)}`;
  });

  await check('gRPC events -> group (IsMember): member creates an event, outsider cannot list them', async () => {
    const event = expect(
      await api(`/api/v1/groups/${g()}/events`, {
        method: 'POST',
        token: tokens.a,
        body: { title: 'CP2 meetup', startsAt: inFuture(2), endsAt: inFuture(3) },
      }),
      201,
      'A creates event'
    );
    ids.event = event.json.eventId;
    return `outsider: ${describe(expect(await api(`/api/v1/groups/${g()}/events`, { token: tokens.c }), 403, 'C lists events'))}`;
  });

  await check('gRPC events -> call (StartCall): "call the group" from an event starts a real call', async () => {
    const res = await api(`/api/v1/events/${ids.event}/call`, {
      method: 'POST',
      token: tokens.a,
      body: { mode: 'CALL', callType: 'AUDIO' },
    });
    if (res.status !== 200 && res.status !== 201) throw new Error(`event call: ${describe(res)}`);
    const callId = res.json?.call?.callId;
    if (!callId) throw new Error(`event call: no call id in ${res.text.slice(0, 160)}`);
    expect(await api(`/api/v1/calls/${callId}/end`, { method: 'POST', token: tokens.a }), 200, 'A ends event call');
    return `call ${callId}`;
  });

  await check('gRPC location -> group (IsMember): member shares location, outsider is refused', async () => {
    const share = expect(
      await api(`/api/v1/groups/${g()}/location/shares`, { method: 'POST', token: tokens.a, body: { durationMinutes: 15 } }),
      201,
      'A starts share'
    );
    ids.shareA = share.json.id;
    return `outsider: ${describe(
      expect(
        await api(`/api/v1/groups/${g()}/location/shares`, { method: 'POST', token: tokens.c, body: { durationMinutes: 15 } }),
        403,
        'C starts share'
      )
    )}`;
  });

  await check('gRPC media -> group (IsMember): member creates an album, outsider cannot list albums', async () => {
    const album = expect(
      await api(`/api/v1/groups/${g()}/albums`, { method: 'POST', token: tokens.a, body: { name: 'CP2 album' } }),
      201,
      'A creates album'
    );
    ids.album = album.json.id;
    expect(await api(`/api/v1/groups/${g()}/albums`, { token: tokens.b }), 200, 'B lists albums');
    return `outsider: ${describe(expect(await api(`/api/v1/groups/${g()}/albums`, { token: tokens.c }), 403, 'C lists albums'))}`;
  });

  await check('gRPC expense -> group (IsMember): member adds an expense, outsider cannot see balances', async () => {
    expect(
      await api(`/api/v1/groups/${g()}/expenses`, {
        method: 'POST',
        token: tokens.a,
        body: {
          title: 'CP2 snacks',
          amount: 100,
          splitType: 'EQUAL',
          participants: [{ userId: users.a.id }, { userId: users.b.id }],
        },
      }),
      201,
      'A adds expense'
    );
    expect(await api(`/api/v1/groups/${g()}/balances`, { token: tokens.b }), 200, 'B reads balances');
    return `outsider: ${describe(expect(await api(`/api/v1/groups/${g()}/balances`, { token: tokens.c }), 403, 'C reads balances'))}`;
  });

  // Probes run inside circleup-net from the other Node service's container. `withCert` presents
  // that service's own valid certificate; without it the TLS handshake itself must fail.
  const probe = (fromService, host, port, urlPath, { withCert }) =>
    docker(['exec', '-T', fromService, 'node', '-e', `
      const fs = require('fs');
      const dir = '/etc/circleup/certs';
      const options = { host: '${host}', port: ${port}, path: '${urlPath}', ca: fs.readFileSync(dir + '/ca/ca.crt'),
        headers: { 'X-User-Id': '${users.a.id}', 'X-User-Role': 'ADMIN', 'X-User-Org': '${org}' } };
      if (${withCert}) {
        options.cert = fs.readFileSync(dir + '/${fromService}/${fromService}.crt');
        options.key = fs.readFileSync(dir + '/${fromService}/${fromService}.key');
      }
      const req = require('https').request(options, (res) => { console.log(res.statusCode); res.resume(); });
      req.on('error', (e) => console.log('ERR ' + (e.code || e.message)));
      req.end();`]);

  await check('another service with a valid certificate cannot send identity headers to media or expense', async () => {
    const media = probe('expense-service', 'media-service', 8083, `/api/v1/groups/${g()}/albums`, { withCert: true });
    const expense = probe('media-service', 'expense-service', 8086, `/api/v1/groups/${g()}/expenses`, { withCert: true });
    if (media !== '401' || expense !== '401') {
      throw new Error(`expected 401 from both, got media ${media}, expense ${expense}`);
    }
    return 'media 401, expense 401';
  });

  await check('media and expense refuse connections without a CircleUp client certificate', async () => {
    const media = probe('expense-service', 'media-service', 8083, '/health', { withCert: false });
    const expense = probe('media-service', 'expense-service', 8086, '/health', { withCert: false });
    if (!media.startsWith('ERR') || !expense.startsWith('ERR')) {
      throw new Error(`expected the TLS handshake to fail, got media ${media}, expense ${expense}`);
    }
    return `media ${media}, expense ${expense}`;
  });

  // ---- Part 2: one admin rule per service ----------------------------------------------------
  await check('admin rules: a non-admin cannot change rules', async () => {
    const res = await api(`/api/v1/admin/media/rules/ORG/${org}`, { method: 'PUT', token: tokens.a, body: { maxAlbumsPerGroup: 1 } });
    return expect(res, 403, 'A changes media rules').status;
  });

  const putRule = async (pathName, body) =>
    expect(await api(pathName, { method: 'PUT', token: tokens.x, body }), 200, `PUT ${pathName}`);

  await check('rule auth: registrationEnabled=false for the org blocks sign-up there only', async () => {
    await putRule(`/api/v1/admin/auth/rules/ORG/${org}`, { registrationEnabled: false });
    const blocked = expectRefused(
      await api('/api/v1/auth/register', { method: 'POST', body: buildRandomUser('Blocked', org) }),
      'register in rule org',
      /registration is currently disabled/i
    );
    expect(
      await api('/api/v1/auth/register', { method: 'POST', body: buildRandomUser('Elsewhere', `${org}-other`) }),
      201,
      'register in another org'
    );
    return `blocked: ${blocked}`;
  });

  await check('rule group: maxGroupSize=2 for the org stops a third member joining', async () => {
    await putRule('/api/admin/rules', { scope: 'ORG', scopeId: org, rules: { maxGroupSize: 2 } });
    const invite = expect(
      await api(`/api/groups/${g()}/invites`, { method: 'POST', token: tokens.a, body: { channel: 'LINK' } }),
      201,
      'create invite'
    );
    return `blocked: ${expectRefused(
      await api(`/api/invites/${invite.json.token}/accept`, {
        method: 'POST',
        token: tokens.c,
        body: { userAccountCreatedAt: users.c.createdAt },
      }),
      'C accepts',
      /maximum size of 2/
    )}`;
  });

  await check('rule location: maxLiveShareDurationMinutes=10 refuses a 30 minute share, allows 5', async () => {
    expect(await api(`/api/v1/location/shares/${ids.shareA}`, { method: 'DELETE', token: tokens.a }), 204, 'A stops share');
    await putRule(`/api/v1/admin/location/rules/ORG/${org}`, { maxLiveShareDurationMinutes: 10 });
    const blocked = expectRefused(
      await api(`/api/v1/groups/${g()}/location/shares`, { method: 'POST', token: tokens.a, body: { durationMinutes: 30 } }),
      '30 minute share',
      /between 1 and 10 minutes/
    );
    expect(
      await api(`/api/v1/groups/${g()}/location/shares`, { method: 'POST', token: tokens.a, body: { durationMinutes: 5 } }),
      201,
      '5 minute share'
    );
    return `blocked: ${blocked}`;
  });

  await check('rule media: maxAlbumsPerGroup=1 refuses a second album', async () => {
    await putRule(`/api/v1/admin/media/rules/ORG/${org}`, { maxAlbumsPerGroup: 1 });
    return `blocked: ${expectRefused(
      await api(`/api/v1/groups/${g()}/albums`, { method: 'POST', token: tokens.a, body: { name: 'second' } }),
      'second album',
      /R-MED-3/
    )}`;
  });

  await check('rule expense: maxExpenseAmountCents=1000 refuses 50.00, allows 5.00', async () => {
    await putRule(`/api/v1/admin/expense/rules/ORG/${org}`, { maxExpenseAmountCents: 1000 });
    const body = (amount) => ({ title: 'CP2 rule', amount, splitType: 'EQUAL', participants: [{ userId: users.a.id }] });
    const blocked = expectRefused(
      await api(`/api/v1/groups/${g()}/expenses`, { method: 'POST', token: tokens.a, body: body(50) }),
      'expense of 50.00',
      /R-EXP-2/
    );
    expect(await api(`/api/v1/groups/${g()}/expenses`, { method: 'POST', token: tokens.a, body: body(5) }), 201, 'expense of 5.00');
    return `blocked: ${blocked}`;
  });

  await check('rule call: callsEnabled=false refuses a new call', async () => {
    await putRule(`/api/v1/admin/call/rules/ORG/${org}`, { callsEnabled: false });
    return `blocked: ${expectRefused(
      await api(`/api/v1/groups/${g()}/calls`, { method: 'POST', token: tokens.a, body: { type: 'AUDIO' } }),
      'start call',
      /turned off/i
    )}`;
  });

  await check('rule events: maxUpcomingEventsPerGroup=1 refuses a second upcoming event', async () => {
    await putRule(`/api/v1/admin/events/rules/ORG/${org}`, { maxUpcomingEventsPerGroup: 1 });
    return `blocked: ${expectRefused(
      await api(`/api/v1/groups/${g()}/events`, {
        method: 'POST',
        token: tokens.a,
        body: { title: 'CP2 second', startsAt: inFuture(5) },
      }),
      'second event',
      /most allowed/
    )}`;
  });

  // ---- Part 3: leaving and deleting a group fan out over gRPC --------------------------------
  await check('gRPC group -> location (StopUserShares): a member who leaves stops sharing', async () => {
    const share = expect(
      // 5 minutes: the org's location rule from part 2 allows at most 10.
      await api(`/api/v1/groups/${g()}/location/shares`, { method: 'POST', token: tokens.b, body: { durationMinutes: 5 } }),
      201,
      'B starts share'
    );
    expect(await api(`/api/groups/${g()}/leave`, { method: 'POST', token: tokens.b }), 204, 'B leaves');
    const active = sql('location_db', `SELECT active FROM location_shares WHERE id = '${share.json.id}'`);
    if (active !== 'f') throw new Error(`B's share is still active after leaving (active=${active})`);
  });

  await check('gRPC group -> location, media, events: deleting the group cleans up all three', async () => {
    const counts = () => ({
      shares: sql('location_db', `SELECT count(*) FROM location_shares WHERE group_id = '${g()}' AND active`),
      albums: sql('media_db', `SELECT count(*) FROM albums WHERE group_id = '${g()}'`),
      events: sql('events_db', `SELECT count(*) FROM events WHERE group_id = '${g()}' AND status = 'SCHEDULED'`),
    });
    const before = counts();
    if (Object.values(before).some((n) => n === '0')) {
      throw new Error(`nothing to clean up before deleting: ${JSON.stringify(before)}`);
    }
    const del = await api(`/api/groups/${g()}`, { method: 'DELETE', token: tokens.a });
    if (del.status !== 200 && del.status !== 204) throw new Error(`delete group: ${describe(del)}`);
    const after = counts();
    if (Object.values(after).some((n) => n !== '0')) {
      throw new Error(`left behind after delete: ${JSON.stringify(after)} (before: ${JSON.stringify(before)})`);
    }
    return `before ${before.shares} active share, ${before.albums} album, ${before.events} event; after 0, 0, 0`;
  });

  const failed = results.filter((r) => !r.ok);
  log(`\nCP2 ${failed.length === 0 ? 'PASSED' : 'FAILED'}: ${results.length - failed.length}/${results.length} checks passed`);
  return { org, groupId: ids.group, results, passed: failed.length === 0 };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  assertSafeTarget(process.env.GATEWAY_URL || 'https://localhost:9443');
  withRulesRestored(stackCommands(dockerRunner([]), process.env.POSTGRES_USER), () => runCp2Flow())
    .then(({ passed }) => process.exit(passed ? 0 : 1))
    .catch((err) => {
      console.error('[FAIL] CP2 flow', err.message);
      process.exit(1);
    });
}
