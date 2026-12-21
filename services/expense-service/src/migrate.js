import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createPool } from './db.js';

const MIGRATION_FILE_RE = /^V(\d+)__([a-zA-Z0-9_]+)\.sql$/;

function sha256(content) {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

export async function runMigrations(pool, migrationsDir = config.migrationsDir) {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    TEXT        PRIMARY KEY,
        filename   TEXT        NOT NULL,
        checksum   TEXT        NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const entries = await fs.readdir(migrationsDir);
    const migrations = entries
      .map((filename) => {
        const match = filename.match(MIGRATION_FILE_RE);
        if (!match) return null;
        return { version: match[1], versionNum: Number(match[1]), filename };
      })
      .filter(Boolean)
      .sort((a, b) => a.versionNum - b.versionNum);

    const { rows } = await client.query('SELECT version, filename, checksum FROM schema_migrations');
    const applied = new Map(rows.map((row) => [row.version, row]));

    const executed = [];
    for (const migration of migrations) {
      const sql = await fs.readFile(path.join(migrationsDir, migration.filename), 'utf8');
      const checksum = sha256(sql);
      const existing = applied.get(migration.version);

      if (existing) {
        if (existing.checksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for version ${migration.version} (${migration.filename}). ` +
              'Never edit an already-applied migration; create a new V<next>__*.sql file instead.'
          );
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (version, filename, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.filename, checksum]
        );
        await client.query('COMMIT');
        executed.push(migration.filename);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    return executed;
  } finally {
    client.release();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const pool = createPool();
  try {
    const executed = await runMigrations(pool);
    console.log(
      executed.length > 0
        ? `Applied migrations: ${executed.join(', ')}`
        : 'Database schema is already up to date.'
    );
  } finally {
    await pool.end();
  }
}
