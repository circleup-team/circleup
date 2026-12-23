import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const generator = fileURLToPath(new URL('./location-gateway.mjs', import.meta.url));
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

test('bounded gateway keeps peer routes, TLS and forward-auth intact', t => {
  const root = mkdtempSync(join(tmpdir(), 'c18-gateway-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'gateway');
  execFileSync(process.execPath, [generator, output, 'bounded']);
  const original = read(new URL('../../infra/apisix/apisix.yaml', import.meta.url));
  const generated = read(join(output, 'apisix.yaml'));
  const positionRoute = /- id: location-protected-user\n[\s\S]*?(?=\n- id:)/;
  assert.equal(generated.replace(positionRoute, ''), original.replace(positionRoute, ''));
  const [route] = generated.match(positionRoute);
  assert.match(route, /serverless-pre-function:[\s\S]*phase: access/);
  assert.match(route, /serverless-post-function:[\s\S]*phase: log/);
  assert.match(route, /require\("ngx\.semaphore"\)\.new\(4\)/);
  assert.match(route, /permits:wait\(3\)/);
  assert.match(route, /position_permit:post\(1\)/);
  assert.equal(route.replace(/    serverless-pre-function:[\s\S]*?    forward-auth:/, '    forward-auth:')
    .replace('      keepalive_pool: 16\n', ''), original.match(positionRoute)[0]);
  const config = read(join(output, 'config.yaml'));
  assert.equal(config.replace('  worker_processes: 4\n', ''),
    read(new URL('../../infra/apisix/config.yaml', import.meta.url)));
});
