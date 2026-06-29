import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  createPool,
  getDatabaseName,
  getMaintenanceDatabaseConfig
} from './pool.js';

const { Client } = pg;

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationPath = resolve(__dirname, 'schema.sql');

function quoteIdentifier(identifier) {
  return `"${String(identifier).replaceAll('"', '""')}"`;
}

async function runSchema(schema) {
  const migrationPool = createPool();

  try {
    await migrationPool.query(schema);
  } finally {
    await migrationPool.end();
  }
}

async function tryCreateDatabase(databaseName, maintenanceDatabase) {
  const client = new Client(getMaintenanceDatabaseConfig(maintenanceDatabase));
  let connected = false;

  try {
    await client.connect();
    connected = true;
    await client.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`);
    return true;
  } catch (error) {
    if (error.code === '42P04') {
      return true;
    }

    if (error.code === '3D000') {
      return false;
    }

    throw error;
  } finally {
    if (connected) {
      await client.end();
    }
  }
}

async function createDatabaseIfMissing(databaseName) {
  if (!databaseName) {
    throw new Error('Cannot create a fallback database because DB_NAME is empty.');
  }

  const maintenanceDatabases = ['postgres', 'template1'];
  let lastError;

  for (const maintenanceDatabase of maintenanceDatabases) {
    try {
      const created = await tryCreateDatabase(databaseName, maintenanceDatabase);
      if (created) {
        console.log(`Database "${databaseName}" is ready.`);
        return;
      }
    } catch (error) {
      lastError = error;
      if (error.code !== '3D000') {
        throw error;
      }
    }
  }

  throw lastError ?? new Error('Could not connect to a maintenance database.');
}

const schema = await readFile(migrationPath, 'utf8');

try {
  await runSchema(schema);
  console.log('Database migration completed.');
} catch (error) {
  if (error.code !== '3D000') {
    throw error;
  }

  const databaseName = getDatabaseName();
  console.log(`Database "${databaseName}" does not exist. Creating it before retrying migration.`);
  await createDatabaseIfMissing(databaseName);
  await runSchema(schema);
  console.log('Database migration completed.');
}
