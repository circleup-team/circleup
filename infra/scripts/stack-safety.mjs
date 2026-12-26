// Shared safety for every smoke and test script that talks to a running stack:
//
// 1. assertSafeTarget() refuses to run against the demo server, or on it, unless
//    ALLOW_SERVER_SMOKE=1 is set for that one run.
// 2. withRulesRestored() puts back exactly the admin rules it found, for every service and every
//    scope, also when a check fails or the script is stopped with Ctrl+C.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'apisix', 'host.docker.internal']);

/** Every database with a `rules` table. */
export const RULE_DATABASES = [
  'auth_db',
  'group_db',
  'chat_db',
  'call_db',
  'events_db',
  'location_db',
  'payment_db',
  'expense_db',
  'media_db',
];

/** Why this run would touch a server, or null when it is a local stack. */
export function serverReason({ urls, env = process.env, repoRoot = REPO_ROOT }) {
  for (const url of urls) {
    const host = new URL(url).hostname;
    if (!LOCAL_HOSTS.has(host)) return `${host} is not this computer`;
  }
  // On the server itself the gateway is localhost too, so look for what deploy/gen-env.sh leaves.
  if (existsSync(path.join(repoRoot, 'deploy', 'generated'))) {
    return 'this checkout is a deployed server (deploy/generated exists)';
  }
  const envFile = path.join(repoRoot, '.env');
  const publicHost =
    env.PUBLIC_HOST ||
    (existsSync(envFile) ? /^\s*PUBLIC_HOST=["']?([^"'\s]+)/m.exec(readFileSync(envFile, 'utf8'))?.[1] : null);
  if (publicHost && !LOCAL_HOSTS.has(publicHost)) return `PUBLIC_HOST is set to ${publicHost}`;
  return null;
}

/** Throws before anything is sent when the target is a server and nobody allowed it on purpose. */
export function assertSafeTarget(urls, options = {}) {
  const env = options.env ?? process.env;
  const reason = serverReason({ ...options, env, urls: [urls].flat() });
  if (reason && env.ALLOW_SERVER_SMOKE !== '1') {
    throw new Error(
      `Refusing to run: ${reason}. This script creates test users and changes admin rules. ` +
        'Read "Smoke and test scripts" in docs/runbooks/deploy.md; ALLOW_SERVER_SMOKE=1 allows one run on purpose.'
    );
  }
}

/** `docker(args, { input })` runs `docker compose ...args`. Queries go through stdin: they can be long. */
export function stackCommands(docker, postgresUser = 'circleup') {
  return {
    sql: (db, query) =>
      docker(
        ['exec', '-T', 'postgres', 'psql', '-U', postgresUser, '-d', db, '-qtA1', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
        { input: query }
      ),
    redis: (args) => docker(['exec', '-T', 'redis', 'redis-cli', ...args]),
  };
}

const READ_RULES = "SELECT coalesce(json_agg(r ORDER BY r::text), '[]') FROM rules r";

/** `sql(db, query)` runs one query through psql and returns its output. */
export function snapshotRules(sql) {
  return new Map(RULE_DATABASES.map((db) => [db, sql(db, READ_RULES)]));
}

/** Writes back the databases whose rules changed and returns their names. */
export function restoreRules(sql, snapshot) {
  const changed = [];
  const failed = [];
  for (const [db, before] of snapshot) {
    try {
      if (sql(db, READ_RULES) === before) continue;
      const rows = `'${before.replaceAll("'", "''")}'`;
      // One transaction (see stackCommands), so the services never read an empty table.
      sql(db, `DELETE FROM rules; INSERT INTO rules SELECT * FROM json_populate_recordset(NULL::rules, ${rows})`);
      if (sql(db, READ_RULES) !== before) throw new Error('the rules still differ after the restore');
      changed.push(db);
    } catch (error) {
      failed.push(`${db}: ${error.message}`);
    }
  }
  if (failed.length > 0) throw new Error(`Could not restore the admin rules. ${failed.join('; ')}`);
  return changed;
}

/** The services cache effective rules for up to 15 minutes. */
export function clearRuleCaches(redis) {
  const keys = redis(['--scan', '--pattern', '*rules:*']).split(/\r?\n/).filter(Boolean);
  if (keys.length > 0) redis(['DEL', ...keys]);
}

/**
 * Runs `work` and then restores every rule. `sql(db, query)` and `redis(args)` must be synchronous:
 * that is what makes the restore on Ctrl+C reliable.
 */
export async function withRulesRestored({ sql, redis, log = console.log }, work) {
  const snapshot = snapshotRules(sql);
  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    const changed = restoreRules(sql, snapshot);
    if (changed.length > 0) clearRuleCaches(redis);
    log(changed.length > 0 ? `Admin rules put back in ${changed.join(', ')}` : 'Admin rules were not changed');
  };
  const stop = () => {
    try {
      restore();
    } catch (error) {
      console.error(error.message);
    }
    process.exit(130);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    return await work();
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    restore();
  }
}
