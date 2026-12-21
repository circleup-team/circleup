import pg from 'pg';
import { config } from './config.js';

export function createPool(dbConfig = config.database) {
  if (dbConfig.connectionString) {
    return new pg.Pool({ connectionString: dbConfig.connectionString });
  }
  return new pg.Pool({
    host: dbConfig.host,
    port: dbConfig.port,
    database: dbConfig.database,
    user: dbConfig.user,
    password: dbConfig.password,
  });
}
