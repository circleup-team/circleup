// D-20 chat check through APISIX against the running Docker stack: live delivery on /ws/chat,
// away members notified, unread counts, deleting your own message and SYSTEM call lines.
//
//   NODE_EXTRA_CA_CERTS=infra/certs/ca/ca.crt node infra/scripts/d20-chat-smoke.mjs
//
// GATEWAY_URL defaults to https://localhost:9443. Exits 1 if any check fails. Changes no rules.
// Local stack only, unless ALLOW_SERVER_SMOKE=1 (docs/runbooks/deploy.md).
import { randomBytes } from 'node:crypto';
import { buildRandomUser, sendJson } from './cp2-smoke.mjs';
import { assertSafeTarget } from './stack-safety.mjs';

const base = (process.env.GATEWAY_URL || 'https://localhost:9443').replace(/\/+$/, '');
assertSafeTarget(base);
const wsBase = base.replace(/^http/i, 'ws');
const runTag = randomBytes(3).toString('hex');
const results = [];
const users = {};
const tokens = {};
let groupId;

const api = (path, options) => sendJson(globalThis.fetch, `${base}${path}`, options);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function expect(res, status, what) {
  if (res.status !== status) {
    throw new Error(`${what}: expected HTTP ${status}, got ${res.status} ${res.text.slice(0, 160)}`);
  }
  return res;
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}${detail ? ` (${detail})` : ''}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL ${name}: ${error.message}`);
  }
}

/** A /ws/chat connection that records every frame it receives. */
async function openChat(token) {
  const socket = new WebSocket(`${wsBase}/ws/chat?token=${encodeURIComponent(token)}`);
  const frames = [];
  socket.addEventListener('message', (event) => frames.push(JSON.parse(event.data)));
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('WebSocket did not open')), { once: true });
  });
  return {
    frames,
    send: (frame) => socket.send(JSON.stringify(frame)),
    close: () => socket.close(),
    async next(predicate, what, ms = 5000) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const found = frames.find(predicate);
        if (found) return found;
        await sleep(50);
      }
      throw new Error(`no ${what} frame within ${ms} ms; got ${JSON.stringify(frames)}`);
    },
  };
}

async function chatNotifications(token) {
  const res = expect(await api('/api/v1/notifications?size=50', { token }), 200, 'list notifications');
  const items = res.json.content || res.json.items || [];
  return items.filter((n) => n.notificationType === 'CHAT_MESSAGE' && n.data?.groupId === groupId);
}

await check('setup: Asha creates a group, Ravi and Meera join, Kiran stays outside', async () => {
  for (const [key, label] of [['asha', 'Asha'], ['ravi', 'Ravi'], ['meera', 'Meera'], ['kiran', 'Kiran']]) {
    users[key] = buildRandomUser(label, `d20-${runTag}`);
    const reg = expect(await api('/api/v1/auth/register', { method: 'POST', body: users[key] }), 201, `register ${label}`);
    users[key].id = reg.json.user.id;
    users[key].createdAt = reg.json.user.createdAt;
    tokens[key] = reg.json.accessToken;
  }
  const group = expect(
    await api('/api/groups', { method: 'POST', token: tokens.asha, body: { name: `D-20 chat ${runTag}`, description: 'D-20' } }),
    201,
    'create group'
  );
  groupId = group.json.id;
  for (const key of ['ravi', 'meera']) {
    const invite = expect(
      await api(`/api/groups/${groupId}/invites`, { method: 'POST', token: tokens.asha, body: { channel: 'LINK' } }),
      201,
      'create invite'
    );
    expect(
      await api(`/api/invites/${invite.json.token}/accept`, {
        method: 'POST',
        token: tokens[key],
        body: { userAccountCreatedAt: users[key].createdAt },
      }),
      200,
      `${key} accepts`
    );
  }
  return `group ${groupId}`;
});

let ravi;
let sent;

await check('Ravi opens the chat on /ws/chat; outsider Kiran is refused', async () => {
  ravi = await openChat(tokens.ravi);
  ravi.send({ type: 'SUBSCRIBE', groupId });
  await ravi.next((f) => f.type === 'SUBSCRIBED', 'SUBSCRIBED');
  const kiran = await openChat(tokens.kiran);
  kiran.send({ type: 'SUBSCRIBE', groupId });
  const refused = await kiran.next((f) => f.type === 'ERROR', 'ERROR');
  kiran.close();
  return `Kiran: ${refused.message}`;
});

await check('a WebSocket without a token is refused by APISIX', async () => {
  const socket = new WebSocket(`${wsBase}/ws/chat`);
  const outcome = await new Promise((resolve) => {
    socket.addEventListener('open', () => resolve('opened'), { once: true });
    socket.addEventListener('error', () => resolve('refused'), { once: true });
  });
  socket.close();
  if (outcome !== 'refused') throw new Error('it opened');
});

await check('Asha sends; Ravi gets it live', async () => {
  sent = expect(
    await api(`/api/v1/groups/${groupId}/messages`, { method: 'POST', token: tokens.asha, body: { body: `Hello ${runTag}` } }),
    201,
    'send'
  ).json;
  const live = await ravi.next((f) => f.type === 'MESSAGE' && f.message.messageId === sent.messageId, 'MESSAGE');
  return `"${live.message.body}"`;
});

await check('away Meera is notified once; Ravi (chat open) is not', async () => {
  let meera = [];
  for (let i = 0; i < 40 && meera.length === 0; i++) {
    await sleep(100);
    meera = await chatNotifications(tokens.meera);
  }
  if (meera.length !== 1) throw new Error(`Meera has ${meera.length} chat notifications`);
  expect(
    await api(`/api/v1/groups/${groupId}/messages`, { method: 'POST', token: tokens.asha, body: { body: 'second' } }),
    201,
    'second send'
  );
  await sleep(1000);
  const again = await chatNotifications(tokens.meera);
  if (again.length !== 1) throw new Error(`Meera was notified ${again.length} times`);
  const ravis = await chatNotifications(tokens.ravi);
  if (ravis.length !== 0) throw new Error(`Ravi has ${ravis.length} chat notifications`);
  return `"${meera[0].title}: ${meera[0].message}"`;
});

await check('Meera has 2 unread; marking the newest read makes it 0', async () => {
  const unread = expect(await api(`/api/v1/groups/${groupId}/messages/unread`, { token: tokens.meera }), 200, 'unread');
  if (unread.json.unreadCount !== 2) throw new Error(`unreadCount ${unread.json.unreadCount}`);
  const history = expect(await api(`/api/v1/groups/${groupId}/messages`, { token: tokens.meera }), 200, 'history');
  const newest = history.json.items.at(-1).messageId;
  const read = expect(
    await api(`/api/v1/groups/${groupId}/messages/read`, { method: 'PUT', token: tokens.meera, body: { messageId: newest } }),
    200,
    'mark read'
  );
  if (read.json.unreadCount !== 0) throw new Error(`after read: ${read.json.unreadCount}`);
});

await check('Ravi cannot delete Asha\'s message; Asha can, and Ravi sees it go', async () => {
  expect(await api(`/api/v1/groups/${groupId}/messages/${sent.messageId}`, { method: 'DELETE', token: tokens.ravi }), 403, 'Ravi deletes');
  const deleted = expect(
    await api(`/api/v1/groups/${groupId}/messages/${sent.messageId}`, { method: 'DELETE', token: tokens.asha }),
    200,
    'Asha deletes'
  );
  if (!deleted.json.deleted || deleted.json.body !== null) throw new Error(JSON.stringify(deleted.json));
  await ravi.next((f) => f.type === 'DELETED' && f.message.messageId === sent.messageId, 'DELETED');
});

await check('a call posts "started" and "ended" SYSTEM lines into the chat', async () => {
  const call = expect(
    await api(`/api/v1/groups/${groupId}/calls`, { method: 'POST', token: tokens.asha, body: { type: 'AUDIO' } }),
    201,
    'start call'
  ).json;
  const started = await ravi.next((f) => f.type === 'MESSAGE' && f.message.type === 'SYSTEM', 'SYSTEM started');
  expect(await api(`/api/v1/calls/${call.callId}/end`, { method: 'POST', token: tokens.asha }), 200, 'end call');
  const ended = await ravi.next(
    (f) => f.type === 'MESSAGE' && f.message.type === 'SYSTEM' && f.message.messageId !== started.message.messageId,
    'SYSTEM ended'
  );
  return `"${started.message.body}", "${ended.message.body}"`;
});

await check('PING gets PONG', async () => {
  ravi.send({ type: 'PING' });
  await ravi.next((f) => f.type === 'PONG', 'PONG');
});

ravi?.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
