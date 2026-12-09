import type { Kysely } from 'kysely';
import { type Migration, type MigrationProvider, Migrator } from 'kysely/migration';
import { migrations as allMigrations } from './migrations/index.js';

export class MigrationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MigrationError';
  }
}

const NEWER_VERSION_MESSAGE =
  'Il database è stato creato da una versione più recente di NB WMS: aggiorna il programma prima di aprirlo.';

function staticProvider(list: Readonly<Record<string, Migration>>): MigrationProvider {
  return { getMigrations: async () => ({ ...list }) };
}

/**
 * Applies every pending migration in a single transaction: either all succeed or the
 * database stays as it was. Refuses databases that contain unknown (newer) migrations.
 */
export async function migrateToLatest(
  // biome-ignore lint/suspicious/noExplicitAny: migrations run before the typed schema exists
  db: Kysely<any>,
  list: Readonly<Record<string, Migration>> = allMigrations,
): Promise<{ applied: string[] }> {
  const migrator = new Migrator({ db, provider: staticProvider(list) });
  const { error, results } = await migrator.migrateToLatest();
  if (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (/corrupted migrations/i.test(text)) {
      throw new MigrationError(NEWER_VERSION_MESSAGE, { cause: error });
    }
    throw new MigrationError(`Aggiornamento del database non riuscito: ${text}`, {
      cause: error,
    });
  }
  return {
    applied: (results ?? [])
      .filter((result) => result.status === 'Success')
      .map((result) => result.migrationName),
  };
}
