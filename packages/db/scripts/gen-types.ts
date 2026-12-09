import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateTypes } from '../src/gen-types.js';
import { migrateToLatest } from '../src/migrate.js';
import { openDatabase } from '../src/open.js';

const target = fileURLToPath(new URL('../../src/schema.generated.ts', import.meta.url));

const handle = openDatabase(':memory:');
try {
  await migrateToLatest(handle.db);
  writeFileSync(target, generateTypes(handle.raw));
  console.log(`Scritto ${target}`);
} finally {
  await handle.close();
}
