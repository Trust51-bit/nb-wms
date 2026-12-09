import type { Migration } from 'kysely/migration';
import * as m0001 from './0001_anagrafiche.js';

/** All migrations, keyed by name; Kysely applies them in alphanumeric order. */
export const migrations: Readonly<Record<string, Migration>> = {
  '0001_anagrafiche': m0001,
};
