import type { Actor } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdjustAuthorized,
  CreateLocation,
  GenerateLocations,
  ImportLocationsCsv,
  UpdateLocation,
} from '../../src/index.js';
import { createActor, createFixture, createUnit, type Fixture, seedStock } from '../fixtures.js';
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

    describe('availability consistency (C-29)', () => {
      const stockAt = (idUbicazione: number) =>
        seedStock(fx, {
          idArticolo: fx.articles.bulk,
          idUbicazione,
          stato: 'disponibile',
          quantita: 3,
        });
      const createTransit = async () =>
        (
          await run(fx, admin, CreateLocation, {
            id_sede: fx.siteId,
            codice: 'TRANS-1',
            descrizione: 'Transito',
            tipo: 'transito',
          })
        ).id_ubicazione;

      it('refuses changing tipo to transito while the location holds stock', async () => {
        await stockAt(fx.locations.shelfA);
        const error = await failure(
          run(fx, admin, UpdateLocation, { id_ubicazione: fx.locations.shelfA, tipo: 'transito' }),
        );
        expect(error.code).toBe('ERRORE_VALIDAZIONE');
        expect(error.fields).toHaveProperty('tipo');
      });

      it('refuses changing tipo away from transito while the location holds stock', async () => {
        const transit = await createTransit();
        await stockAt(transit);
        const error = await failure(
          run(fx, admin, UpdateLocation, { id_ubicazione: transit, tipo: 'stoccaggio' }),
        );
        expect(error.code).toBe('ERRORE_VALIDAZIONE');
        expect(error.fields).toHaveProperty('tipo');
      });

      it('refuses deactivation while the location holds stock', async () => {
        await stockAt(fx.locations.shelfA);
        const error = await failure(
          run(fx, admin, UpdateLocation, { id_ubicazione: fx.locations.shelfA, attiva: false }),
        );
        expect(error.code).toBe('ERRORE_VALIDAZIONE');
        expect(error.fields).toHaveProperty('attiva');
      });

      it('refuses deactivation while a product unit is located there', async () => {
        const unit = await createUnit(fx.db, fx.articles.serial);
        await fx.db
          .updateTable('UNITA_PRODOTTO')
          .set({ id_ubicazione: fx.locations.shelfB })
          .where('id_unita_prodotto', '=', unit)
          .execute();
        const error = await failure(
          run(fx, admin, UpdateLocation, { id_ubicazione: fx.locations.shelfB, attiva: false }),
        );
        expect(error.fields).toHaveProperty('attiva');
      });

      it('allows both changes on an empty location', async () => {
        await run(fx, admin, UpdateLocation, {
          id_ubicazione: fx.locations.shelfA,
          tipo: 'transito',
        });
        await run(fx, admin, UpdateLocation, {
          id_ubicazione: fx.locations.shelfA,
          tipo: 'stoccaggio',
        });
        await run(fx, admin, UpdateLocation, { id_ubicazione: fx.locations.shelfA, attiva: false });
        const row = await fx.db
          .selectFrom('UBICAZIONE')
          .select(['tipo', 'attiva'])
          .where('id_ubicazione', '=', fx.locations.shelfA)
          .executeTakeFirstOrThrow();
        expect(row).toEqual({ tipo: 'stoccaggio', attiva: 0 });
      });

      it('still allows reactivating or unrelated changes on a stocked location', async () => {
        await stockAt(fx.locations.shelfA);
        await run(fx, admin, UpdateLocation, {
          id_ubicazione: fx.locations.shelfA,
          tipo: 'stoccaggio',
          descrizione: 'ok',
          attiva: true,
        });
      });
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
    it('I-4 rejects a NUL or a lone surrogate in a rack part', async () => {
      const nul = await failure(
        run(fx, admin, GenerateLocations, generateInput({ corsie: ['A\u0000'] })),
      );
      expect(nul.code).toBe('ERRORE_VALIDAZIONE');
      const lone = await failure(
        run(fx, admin, GenerateLocations, generateInput({ zona: 'a\ud800' })),
      );
      expect(lone.code).toBe('ERRORE_VALIDAZIONE');
    });

    it('I-2 rejects a generated code longer than 64 characters', async () => {
      const long = 'C'.repeat(60);
      const error = await failure(
        run(fx, admin, GenerateLocations, generateInput({ corsie: [long], zona: 'ZONA' })),
      );
      expect(error.code).toBe('ERRORE_VALIDAZIONE');
    });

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

    it('rejects a NUL in the description with a row error', async () => {
      const csv = [HEADER, rows[0], 'imp-3;Te\u0000sto;stoccaggio;;;;;'].join('\n');
      const error = await failure(run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv }));
      expect(error.code).toBe('IMPORT_NON_VALIDO');
      expect(Object.keys(error.fields ?? {})).toEqual(['riga_3']);
      expect(await codesLike('IMP-')).toEqual([]);
    });

    it('rejects an oversized code with a row error', async () => {
      const csv = [HEADER, `${'a'.repeat(1_900_000)};Enorme;stoccaggio;;;;;`].join('\n');
      const error = await failure(run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv }));
      expect(error.code).toBe('IMPORT_NON_VALIDO');
      expect(Object.keys(error.fields ?? {})).toEqual(['riga_2']);
    });

    it('rejects invisible characters and over-long rack parts per row', async () => {
      const csv = [
        HEADER,
        'imp-4;Ok;stoccaggio;z\u200b;;;;',
        `imp-5;Ok;stoccaggio;${'z'.repeat(65)};;;;`,
      ].join('\n');
      const error = await failure(run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv }));
      expect(Object.keys(error.fields ?? {})).toEqual(['riga_2', 'riga_3']);
    });

    it('stores lowercase rack parts uppercase', async () => {
      await run(fx, admin, ImportLocationsCsv, {
        id_sede: fx.siteId,
        csv: [HEADER, 'imp-6;Minuscole;stoccaggio;z;a;b;c;d'].join('\n'),
      });
      const row = await fx.db
        .selectFrom('UBICAZIONE')
        .selectAll()
        .where('codice', '=', 'IMP-6')
        .executeTakeFirstOrThrow();
      expect([row.zona, row.corsia, row.scaffale, row.livello, row.posizione]).toEqual([
        'Z',
        'A',
        'B',
        'C',
        'D',
      ]);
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

  describe('hardening', () => {
    const create = (codice: string) =>
      run(fx, admin, CreateLocation, {
        id_sede: fx.siteId,
        codice,
        descrizione: 'prova',
        tipo: 'stoccaggio',
      });

    it('I-5 NFC and NFD spellings of a code collide', async () => {
      await create('\u00e9-1');
      const error = await failure(create('e\u0301-1'));
      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.message).toMatch(/esiste già/);
    });

    it('I-5 NFC and NFD codes in one CSV collide', async () => {
      const csv = `${HEADER}\n\u00e9x;d;stoccaggio;;;;;\ne\u0301x;d;stoccaggio;;;;;`;
      const error = await failure(run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv }));
      expect(error.code).toBe('IMPORT_NON_VALIDO');
    });

    it('M-7 a CSV with only the header is refused', async () => {
      const error = await failure(
        run(fx, admin, ImportLocationsCsv, { id_sede: fx.siteId, csv: `${HEADER}\n` }),
      );
      expect(error.code).toBe('IMPORT_NON_VALIDO');
    });
  });
});
