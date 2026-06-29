import pg from 'pg';

const { Pool } = pg;

export const DEFAULT_DATABASE = 'bare_metal_exchange';

function optionalEnv(name) {
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function envString(name, fallback) {
  return optionalEnv(name) ?? fallback;
}

function envInteger(name, fallback) {
  const value = optionalEnv(name);
  if (value === undefined) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function decodeUrlPart(value) {
  return value ? decodeURIComponent(value) : undefined;
}

function configFromDatabaseUrl(connectionString) {
  const url = new URL(connectionString);
  const database = decodeUrlPart(url.pathname.replace(/^\//, '')) ?? DEFAULT_DATABASE;

  return {
    host: url.hostname || envString('DB_HOST', 'localhost'),
    port: url.port ? envIntegerFromValue(url.port, 5432) : envInteger('DB_PORT', 5432),
    database,
    user: decodeUrlPart(url.username) ?? envString('DB_USER', 'postgres'),
    password: decodeUrlPart(url.password) ?? envString('DB_PASSWORD', '')
  };
}

function envIntegerFromValue(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getDatabaseConfig(overrides = {}) {
  const connectionString = optionalEnv('DATABASE_URL');
  const baseConfig = connectionString
    ? configFromDatabaseUrl(connectionString)
    : {
        host: envString('DB_HOST', 'localhost'),
        port: envInteger('DB_PORT', 5432),
        database: envString('DB_NAME', DEFAULT_DATABASE),
        user: envString('DB_USER', 'postgres'),
        password: envString('DB_PASSWORD', '')
      };

  return {
    ...baseConfig,
    max: envInteger('PG_POOL_SIZE', 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ...overrides
  };
}

export function createPool(overrides = {}) {
  return new Pool(getDatabaseConfig(overrides));
}

export function getDatabaseName() {
  return getDatabaseConfig().database;
}

export function getMaintenanceDatabaseConfig(database = 'postgres') {
  return getDatabaseConfig({ database, max: 1 });
}

export const pool = createPool();

export async function withClient(fn) {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
