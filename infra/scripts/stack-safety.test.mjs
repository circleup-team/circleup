import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertSafeTarget, RULE_DATABASES, withRulesRestored } from './stack-safety.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const checkout = () => mkdtempSync(path.join(tmpdir(), 'cu-safety-'));

/** A stand-in for psql: one `rules` value per database. */
function fakeStack() {
  const rules = new Map(RULE_DATABASES.map((db) => [db, `[{"scope":"GLOBAL","note":"it's ${db}"}]`]));
  const redisCalls = [];
  return {
    rules,
    redisCalls,
    sql: (db, query) => {
      if (query.startsWith('SELECT')) return rules.get(db);
      const json = /json_populate_recordset\(NULL::rules, '(.*)'\)$/s.exec(query)[1];
      rules.set(db, json.replaceAll("''", "'"));
      return '';
    },
    redis: (args) => {
      redisCalls.push(args);
      return args[0] === '--scan' ? 'auth:rules:GLOBAL\nchat:rules:GLOBAL:GLOBAL' : '';
    },
    log: () => {},
  };
}

describe('stack-safety', () => {
  it('allows a local stack and refuses a remote gateway', () => {
    const repoRoot = checkout();
    assertSafeTarget('https://localhost:9443', { env: {}, repoRoot });
    assertSafeTarget(['http://127.0.0.1:9080', 'https://localhost:5173'], { env: {}, repoRoot });
    assert.throws(() => assertSafeTarget('https://demo.example', { env: {}, repoRoot }), /demo\.example is not this computer/);
    assert.throws(() => assertSafeTarget('https://demo.example', { env: { ALLOW_SERVER_SMOKE: 'yes' }, repoRoot }), /Refusing/);
    assertSafeTarget('https://demo.example', { env: { ALLOW_SERVER_SMOKE: '1' }, repoRoot });
  });

  it('refuses on the server itself, where the gateway is localhost too', () => {
    const generated = checkout();
    mkdirSync(path.join(generated, 'deploy', 'generated'), { recursive: true });
    assert.throws(() => assertSafeTarget('https://localhost:9443', { env: {}, repoRoot: generated }), /deployed server/);
    const withHost = checkout();
    writeFileSync(path.join(withHost, '.env'), 'A=1\nPUBLIC_HOST=demo.example\n');
    assert.throws(() => assertSafeTarget('https://localhost:9443', { env: {}, repoRoot: withHost }), /PUBLIC_HOST/);
  });

  it('puts back the rules of every service, also when the run fails', async () => {
    const stack = fakeStack();
    const before = new Map(stack.rules);
    await assert.rejects(
      withRulesRestored(stack, async () => {
        for (const db of RULE_DATABASES) stack.rules.set(db, '[]');
        throw new Error('a check failed');
      }),
      /a check failed/
    );
    assert.deepEqual(stack.rules, before);
    assert.deepEqual(stack.redisCalls.at(-1), ['DEL', 'auth:rules:GLOBAL', 'chat:rules:GLOBAL:GLOBAL']);
  });

  it('writes nothing when no rule changed', async () => {
    const stack = fakeStack();
    assert.equal(await withRulesRestored(stack, async () => 'result'), 'result');
    assert.equal(stack.redisCalls.length, 0);
  });

  it('knows every database that has a rules table', () => {
    const init = readFileSync(path.join(ROOT, 'infra', 'postgres', 'init.sql'), 'utf8');
    const databases = [...init.matchAll(/CREATE DATABASE (\w+)/gi)].map((match) => match[1]);
    assert.deepEqual([...RULE_DATABASES].sort(), databases.sort());
  });

  it('guards every script that talks to a running stack', () => {
    const scripts = [
      'infra/scripts/cp1-smoke.mjs',
      'infra/scripts/cp2-smoke.mjs',
      'infra/scripts/d20-chat-smoke.mjs',
      'infra/scripts/d26-payment-smoke.mjs',
      'tests/c18-gateway.mjs',
      'tests/e2e/cp3/cp3-demo.mjs',
      'tests/load/calls.js',
      'tests/load/location.js',
      'tests/load/c18-location.js',
    ];
    for (const script of scripts) {
      assert.match(readFileSync(path.join(ROOT, script), 'utf8'), /^\s*assert(SafeTarget|LocalBase)\(/m, script);
    }
  });
});
