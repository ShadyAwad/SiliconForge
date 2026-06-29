import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withClient, pool } from './pool.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationPath = resolve(__dirname, 'schema.sql');

await withClient(async (client) => {
  const schema = await readFile(migrationPath, 'utf8');
  await client.query(schema);
});

await pool.end();
