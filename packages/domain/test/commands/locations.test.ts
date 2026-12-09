import type { Actor } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdjustAuthorized,
  CreateLocation,
  GenerateLocations,
  ImportLocationsCsv,
  UpdateLocation,
} from '../../src/index.js';
import { createActor, createFixture, type Fixture } from '../fixtures.js';
import { failure, run } from './helpers.js';

const HEADER = 'codice;descrizione;tipo;zona;corsia;scaffale;livello;posizione';

describe('location commands', () => {
  let fx: Fixture;
  let admin: Actor;

  beforeEach(async () => {
    fx = await createFixture();
    admin = await createActor(fx, 'amministratore');
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  const codesLike = async (prefix: string) =>
    (
      await fx.db
        .selectFrom('UBICAZIONE')
        .select('codice')
        .where('id_sede', '=', fx.siteId)
        .where('codice', 'like', `${prefix}%`)
        .orderBy('codice')
        .execute()
    ).map((r) => r.codice);

  const generateInput = (over: Record<string, unknown> = {}) => ({
    id_sede: fx.siteId,
    tipo: 'stoccaggio',
    zona: 'g',
    corsie: ['a', 'b'],
    scaffali: { da: 1, a: 2 },
    livelli: ['1', '2'],
    posizioni: ['x'],
    ...over,
  });

  describe('CreateLocation', () => {
    const input = (codice: string) => ({
      id_sede: fx.siteId,
      codice,
      descrizione: 'Scaffale A',
      tipo: 'stoccaggio',
    });

    it('normalizes the code (C-27)', async () => {
      const created = await run(fx, admin, CreateLocation, input(' nuova-01 '));
      const row = await fx.db
        .selectFrom('UBICAZIONE')
        .selectAll()
        .where('id_ubicazione', '=', created.id_ubicazione)
        .executeTakeFirstOrThrow();
      expect(row.codice).toBe('NUOVA-01');
      expect(row.attiva).toBe(1);
    });

    it('rejects a duplicate code in the same site with a readable message', async () => {
      await run(fx, admin, CreateLocation, input('DUP-1'));
      const error = await failure(run(fx, admin, CreateLocation, input(' dup-1')));
      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields?.codice).toMatch(/esiste già/);
    });

    it('accepts the same code in another site', async () => {
      await run(fx, admin, CreateLocation, input('DUP-2'));
      await run(fx, admin, CreateLocation, { ...input('DUP-2'), id_sede: fx.otherSiteId });
    });

    it('rejects an unknown site', async () => {
      const error = await failure(
        run(fx, admin, CreateLocation, { ...input('Z-1'), id_sede: 99999 }),
      );
      expect(error.code).toBe('NON_TROVATO');
    });
  });

  describe('UpdateLocation', () => {
    it('changes the given fields and audits before/after', async () => {
      await run(fx, admin, UpdateLocation, {
        id_ubicazione: fx.locations.shelfA,
        descrizione: 'Nuova descrizione',
        bloccata: true,
      });
      const row = await fx.db
        .selectFrom('UBICAZIONE')
        .selectAll()
        .where('id_ubicazione', '=', fx.locations.shelfA)
        .executeTakeFirstOrThrow();
      expect(row.descrizione).toBe('Nuova descrizione');
      expect(row.bloccata).toBe(1);
      const audit = await fx.db
        .selectFrom('AUDIT_EVENTO')
        .selectAll()
        .where('entita', '=', 'UBICAZIONE')
        .where('id_entita', '=', fx.locations.shelfA)
        .executeTakeFirstOrThrow();
      expect(JSON.parse(String(audit.prima))).toMatchObject({ bloccata: 0 });
      expect(JSON.parse(String(audit.dopo))).toMatchObject({ bloccata: 1 });
    });

    it('does not change the code', async () => {
      const before = await codesLike('');
      await run(fx, admin, UpdateLocation, {
        id_ubicazione: fx.locations.shelfA,
        codice: 'ALTRO',
        descrizione: 'x',
      }).catch(() => undefined);
      expect(await codesLike('')).toEqual(before);
    });

    it('rejects an unknown id', async () => {
      const error = await failure(
        run(fx, admin, UpdateLocation, { id_ubicazione: 99999, attiva: false }),
      );
      expect(error.code).toBe('NON_TROVATO');
    });

    it('a deactivated location no longer accepts movements', async () => {
      await run(fx, admin, UpdateLocation, { id_ubicazione: fx.locations.shelfA, attiva: false });
      const error = await failure(
        run(fx, admin, AdjustAuthorized, {
          tipo: 'ADJUSTMENT_IN',
          id_articolo: fx.articles.bulk,
          quantita: 1,
          id_ubicazione: fx.locations.shelfA,
          stato: 'disponibile',
          motivo: 'Test rettifica',
        }),
      );
      expect(error.code).toBe('UBICAZIONE_NON_ATTIVA');
    });
  });

  describe('GenerateLocations', () => {
    it('generates 2x2x2x1 codes and skips existing ones on rerun', async () => {
      const first = await run(fx, admin, GenerateLocations, generateInput());
      expect(first.creati).toBe(8);
      expect(first.saltati).toEqual([]);
      expect(await codesLike('G-')).toEqual([
        'G-A-01-1-X',
        'G-A-01-2-X',
        'G-A-02-1-X',
        'G-A-02-2-X',
        'G-B-01-1-X',
        'G-B-01-2-X',
        'G-B-02-1-X',
        'G-B-02-2-X',
      ]);
      const second = await run(fx, admin, GenerateLocations, generateInput());
      expect(second.creati).toBe(0);
      expect(second.saltati).toHaveLength(8);
    });

    it('rejects more than 2,000 locations', async () => {
      const error = await failure(
        run(
          fx,
          admin,
          GenerateLocations,
          generateInput({
            scaffali: { da: 1, a: 99 },
            livelli: ['1', '2', '3', '4', '5', '6'],
            posizioni: ['x', 'y'],
          }),
        ),
      );
      expect(error.code).toBe('IMPORT_NON_VALIDO');
      expect(await codesLike('G-')).toEqual([]);
    });

    it('rejects an inverted shelf range', async () => {
      const error = await failure(
        run(fx, admin, GenerateLocations, generateInput({ scaffali: { da: 5, a: 2 } })),
      );
      expect(error.code).toBe('ERRORE_VALIDAZIONE');
    });
  });

  describe('ImportLocationsCsv', () => {
    const rows = ['imp-1;Prima;stoccaggio;Z;A;01;1;1', 'imp-2;Seconda;prelievo;;;;;'];

    it('imports a valid CSV, empty optional cells become null', async () => {
      const result = await run(fx, admin, ImportLocationsCsv, {
        id_sede: fx.siteId,
        csv: [HEADER, ...rows].join('\n'),
      });
      expect(result.creati).toBe(2);
      const row = await fx.db
        .selectFrom('UBICAZIONE')
        .selectAll()
        .where('codice', '=', 'IMP-2')
        .executeTakeFirstOrThrow();
      expect(row.zona).toBeNull();
      expect(row.tipo).toBe('prelievo');
    });

    it('accepts BOM, CRLF, case-insensitive header and a trailing blank line', async () => {
      const csv = `﻿${HEADER.toUpperCase()}\r\n${rows.join('\r\n')}\r\n\r\n`;
      const result = await run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv });
      expect(result.creati).toBe(2);
    });

    it('rejects a wrong type on line 3 and creates nothing', async () => {
      const csv = [HEADER, rows[0], 'imp-3;Terza;sbagliato;;;;;'].join('\n');
      const error = await failure(run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv }));
      expect(error.code).toBe('IMPORT_NON_VALIDO');
      expect(Object.keys(error.fields ?? {})).toEqual(['riga_3']);
      expect(await codesLike('IMP-')).toEqual([]);
    });

    it('rejects duplicate codes inside the file and codes already in the site', async () => {
      const dup = [HEADER, rows[0], rows[0]].join('\n');
      const e1 = await failure(
        run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv: dup }),
      );
      expect(Object.keys(e1.fields ?? {})).toEqual(['riga_3']);
      const current = await fx.db
        .selectFrom('UBICAZIONE')
        .select('codice')
        .where('id_ubicazione', '=', fx.locations.shelfA)
        .executeTakeFirstOrThrow();
      const e2 = await failure(
        run(fx, admin, ImportLocationsCsv, {
          id_sede: fx.siteId,
          csv: `${HEADER}\n${current.codice};Dup;stoccaggio;;;;;`,
        }),
      );
      expect(Object.keys(e2.fields ?? {})).toEqual(['riga_2']);
    });

    it('rejects a missing or wrong header', async () => {
      const error = await failure(
        run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv: rows.join('\n') }),
      );
      expect(error.code).toBe('IMPORT_NON_VALIDO');
      expect(Object.keys(error.fields ?? {})).toEqual(['riga_1']);
    });

    it('rejects more than 2,000 rows', async () => {
      const many = Array.from({ length: 2001 }, (_, i) => `m-${i};D;stoccaggio;;;;;`);
      const error = await failure(
        run(fx, admin, ImportLocationsCsv, {
          id_sede: fx.siteId,
          csv: [HEADER, ...many].join('\n'),
        }),
      );
      expect(error.code).toBe('IMPORT_NON_VALIDO');
    });
  });
});
