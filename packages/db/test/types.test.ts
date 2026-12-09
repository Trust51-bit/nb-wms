import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Generated } from 'kysely';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { type DB, generateTypes, migrateToLatest } from '../src/index.js';
import { memoryDb } from './helpers.js';

const GENERATED_FILE = fileURLToPath(new URL('../src/schema.generated.ts', import.meta.url));

describe('generated schema types', () => {
  it('schema.generated.ts is up to date with the migrations', async () => {
    const handle = memoryDb();
    try {
      await migrateToLatest(handle.db);
      expect(generateTypes(handle.raw)).toBe(readFileSync(GENERATED_FILE, 'utf8'));
    } finally {
      await handle.close();
    }
  });

  it('maps NOT NULL, nullable and defaulted columns', () => {
    expectTypeOf<DB['MOVIMENTO_STOCK']['tipo']>().toEqualTypeOf<string>();
    expectTypeOf<DB['MOVIMENTO_STOCK']['quantita']>().toEqualTypeOf<number>();
    expectTypeOf<DB['UTENTE']['bloccato_fino']>().toEqualTypeOf<string | null>();
    expectTypeOf<DB['UTENTE']['id_utente']>().toEqualTypeOf<Generated<number>>();
    expectTypeOf<DB['UTENTE']['tentativi_falliti']>().toEqualTypeOf<Generated<number>>();
    expectTypeOf<DB['V_DISPONIBILITA']['libera']>().toEqualTypeOf<number | null>();
  });
});
