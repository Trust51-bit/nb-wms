import { DomainError } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyMovements, type MovementInput } from '../../src/index.js';
import { balanceOf, createFixture, createUnit, type Fixture, seedStock } from '../fixtures.js';

describe('applyMovements', () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await createFixture();
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  function apply(movements: MovementInput[], idempotencyKey = 'k') {
    const ctx = { actor: fx.actor, origin: 'ui' as const, idempotencyKey };
    return fx.db.transaction().execute((trx) => applyMovements(trx, ctx, movements));
  }

  async function failureCode(movements: MovementInput[]): Promise<string> {
    try {
      await apply(movements);
      return 'OK';
    } catch (error) {
      return error instanceof DomainError ? error.code : `NOT_A_DOMAIN_ERROR: ${String(error)}`;
    }
  }

  async function countMovements(): Promise<number> {
    const row = await fx.db
      .selectFrom('MOVIMENTO_STOCK')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirstOrThrow();
    return row.n;
  }

  function adjustIn(quantita: number, idUbicazioneA: number): MovementInput {
    return {
      tipo: 'ADJUSTMENT_IN',
      idArticolo: fx.articles.bulk,
      quantita,
      idUbicazioneA,
      statoA: 'disponibile',
    };
  }

  it('R-20 movements are append-only and balances follow them', async () => {
    const { locations: loc, articles } = fx;
    const first = await apply([adjustIn(5, loc.shelfA)], 'k1');
    const second = await apply(
      [
        {
          tipo: 'OUTBOUND',
          idArticolo: articles.bulk,
          quantita: 2,
          idUbicazioneDa: loc.shelfA,
          statoDa: 'disponibile',
          rifTipo: 'RIGA_PRELIEVO',
          rifId: 7,
          nota: 'uscita',
        },
      ],
      'k2',
    );

    expect(first.movementIds).toHaveLength(1);
    expect(second.movementIds).toHaveLength(1);
    const rows = await fx.db
      .selectFrom('MOVIMENTO_STOCK')
      .selectAll()
      .orderBy('id_movimento')
      .execute();
    expect(rows.map((r) => [r.tipo, r.quantita, r.stato_da, r.stato_a])).toEqual([
      ['ADJUSTMENT_IN', 5, null, 'disponibile'],
      ['OUTBOUND', 2, 'disponibile', null],
    ]);
    expect(rows[1]).toMatchObject({
      id_utente: fx.technicianId,
      origine: 'ui',
      rif_tipo: 'RIGA_PRELIEVO',
      rif_id: 7,
      nota: 'uscita',
    });
    expect(await balanceOf(fx.db, articles.bulk, loc.shelfA, 'disponibile')).toBe(3);
  });

  it('R-21 rejects a movement that would make a balance negative', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 1,
    });
    const before = await countMovements();

    const code = await failureCode([
      {
        tipo: 'ADJUSTMENT_IN',
        idArticolo: fx.articles.bulk,
        quantita: 4,
        idUbicazioneA: fx.locations.shelfB,
        statoA: 'disponibile',
      },
      {
        tipo: 'OUTBOUND',
        idArticolo: fx.articles.bulk,
        quantita: 2,
        idUbicazioneDa: fx.locations.shelfA,
        statoDa: 'disponibile',
      },
    ]);

    expect(code).toBe('SALDO_INSUFFICIENTE');
    expect(await countMovements()).toBe(before);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(1);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfB, 'disponibile')).toBe(0);
  });

  it('R-19 the movement site is the site of the location', async () => {
    const result = await apply([adjustIn(3, fx.locations.otherSite)]);

    const row = await fx.db
      .selectFrom('MOVIMENTO_STOCK')
      .select('id_sede')
      .where('id_movimento', '=', result.movementIds[0] ?? -1)
      .executeTakeFirstOrThrow();
    expect(row.id_sede).toBe(fx.otherSiteId);
    expect(result.touched).toEqual([{ idArticolo: fx.articles.bulk, idSede: fx.otherSiteId }]);
  });

  it('R-23 transfer within a site keeps the state', async () => {
    const { locations: loc, articles } = fx;
    await seedStock(fx, {
      idArticolo: articles.bulk,
      idUbicazione: loc.shelfA,
      stato: 'controllo',
      quantita: 5,
    });

    const result = await apply([
      {
        tipo: 'TRANSFER',
        idArticolo: articles.bulk,
        quantita: 2,
        idUbicazioneDa: loc.shelfA,
        idUbicazioneA: loc.shelfB,
        statoDa: 'controllo',
        statoA: 'controllo',
      },
    ]);

    expect(await balanceOf(fx.db, articles.bulk, loc.shelfA, 'controllo')).toBe(3);
    expect(await balanceOf(fx.db, articles.bulk, loc.shelfB, 'controllo')).toBe(2);
    expect(await balanceOf(fx.db, articles.bulk, loc.shelfB, 'disponibile')).toBe(0);
    expect(result.touched).toEqual([{ idArticolo: articles.bulk, idSede: fx.siteId }]);
  });

  it('T-05 writes rounded absolute balances (0.1 + 0.2 → 0.3)', async () => {
    await apply([adjustIn(0.1, fx.locations.shelfA), adjustIn(0.2, fx.locations.shelfA)]);

    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(0.3);
  });

  it('derives movement keys k#1, k#2 from the command key', async () => {
    const result = await apply(
      [adjustIn(1, fx.locations.shelfA), adjustIn(2, fx.locations.shelfB)],
      'k',
    );

    const rows = await fx.db
      .selectFrom('MOVIMENTO_STOCK')
      .select(['id_movimento', 'chiave_idempotenza'])
      .orderBy('id_movimento')
      .execute();
    expect(rows.map((r) => r.chiave_idempotenza)).toEqual(['k#1', 'k#2']);
    expect(result.movementIds).toEqual(rows.map((r) => r.id_movimento));
  });

  it('keeps a balance row at zero when the stock runs out', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 2,
    });

    await apply([
      {
        tipo: 'ADJUSTMENT_OUT',
        idArticolo: fx.articles.bulk,
        quantita: 2,
        idUbicazioneDa: fx.locations.shelfA,
        statoDa: 'disponibile',
      },
    ]);

    const rows = await fx.db.selectFrom('SALDO_STOCK').select('quantita').execute();
    expect(rows).toEqual([{ quantita: 0 }]);
  });

  it('locked location → UBICAZIONE_BLOCCATA', async () => {
    expect(await failureCode([adjustIn(1, fx.locations.locked)])).toBe('UBICAZIONE_BLOCCATA');
  });

  it('inactive location → UBICAZIONE_NON_ATTIVA', async () => {
    expect(await failureCode([adjustIn(1, fx.locations.inactive)])).toBe('UBICAZIONE_NON_ATTIVA');
  });

  it('unknown location → NON_TROVATO', async () => {
    expect(await failureCode([adjustIn(1, 9999)])).toBe('NON_TROVATO');
  });

  it('rejects a forbidden transition before writing', async () => {
    const code = await failureCode([
      {
        tipo: 'INBOUND',
        idArticolo: fx.articles.bulk,
        quantita: 1,
        idUbicazioneA: fx.locations.shelfA,
        statoA: 'disponibile',
      },
    ]);

    expect(code).toBe('TRANSIZIONE_NON_AMMESSA');
    expect(await countMovements()).toBe(0);
  });

  it('a block records its reason on the movement', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 3,
    });

    await apply([
      {
        tipo: 'STOCK_BLOCK',
        idArticolo: fx.articles.bulk,
        quantita: 1,
        idUbicazioneDa: fx.locations.shelfA,
        idUbicazioneA: fx.locations.quarantine,
        statoDa: 'disponibile',
        statoA: 'bloccato',
        motivoBlocco: 'QUARANTENA',
      },
    ]);

    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(2);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.quarantine, 'bloccato')).toBe(1);
  });

  it('unknown block reason → ERRORE_VALIDAZIONE', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 3,
    });

    const code = await failureCode([
      {
        tipo: 'STOCK_BLOCK',
        idArticolo: fx.articles.bulk,
        quantita: 1,
        idUbicazioneDa: fx.locations.shelfA,
        statoDa: 'disponibile',
        statoA: 'bloccato',
        motivoBlocco: 'INVENTATO',
      },
    ]);

    expect(code).toBe('ERRORE_VALIDAZIONE');
  });

  it('R-23 rejects a transfer between sites', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 3,
    });
    const before = await countMovements();

    const code = await failureCode([
      {
        tipo: 'TRANSFER',
        idArticolo: fx.articles.bulk,
        quantita: 1,
        idUbicazioneDa: fx.locations.shelfA,
        idUbicazioneA: fx.locations.otherSite,
        statoDa: 'disponibile',
        statoA: 'disponibile',
      },
    ]);

    expect(code).toBe('TRANSIZIONE_NON_AMMESSA');
    expect(await countMovements()).toBe(before);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(3);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.otherSite, 'disponibile')).toBe(0);
  });

  it('rejects a block that moves stock to another site', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 3,
    });

    const code = await failureCode([
      {
        tipo: 'STOCK_BLOCK',
        idArticolo: fx.articles.bulk,
        quantita: 1,
        idUbicazioneDa: fx.locations.shelfA,
        idUbicazioneA: fx.locations.otherSite,
        statoDa: 'disponibile',
        statoA: 'bloccato',
        motivoBlocco: 'QUARANTENA',
      },
    ]);

    expect(code).toBe('TRANSIZIONE_NON_AMMESSA');
  });

  it('touched lists each (article, site) pair once', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 3,
    });

    const result = await apply([
      {
        tipo: 'TRANSFER',
        idArticolo: fx.articles.bulk,
        quantita: 1,
        idUbicazioneDa: fx.locations.shelfA,
        idUbicazioneA: fx.locations.shelfB,
        statoDa: 'disponibile',
        statoA: 'disponibile',
      },
      adjustIn(1, fx.locations.otherSite),
      adjustIn(1, fx.locations.shelfB),
      adjustIn(1, fx.locations.otherSite),
    ]);

    expect(result.touched).toEqual([
      { idArticolo: fx.articles.bulk, idSede: fx.siteId },
      { idArticolo: fx.articles.bulk, idSede: fx.otherSiteId },
    ]);
  });

  describe('serial articles', () => {
    async function unitRow(id: number) {
      return fx.db
        .selectFrom('UNITA_PRODOTTO')
        .selectAll()
        .where('id_unita_prodotto', '=', id)
        .executeTakeFirstOrThrow();
    }

    it('serial: requires the unit and updates its location and version', async () => {
      const { locations: loc, articles } = fx;
      const missing = await failureCode([
        {
          tipo: 'ADJUSTMENT_IN',
          idArticolo: articles.serial,
          quantita: 1,
          idUbicazioneA: loc.shelfA,
          statoA: 'disponibile',
        },
      ]);
      expect(missing).toBe('ESEMPLARE_RICHIESTO');

      const unit = await createUnit(fx.db, articles.serial);
      await seedStock(fx, {
        idArticolo: articles.serial,
        idUbicazione: loc.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });
      expect(await unitRow(unit)).toMatchObject({
        id_ubicazione: loc.shelfA,
        id_sede: fx.siteId,
        stato_stock: 'disponibile',
        presenza: 'presente',
        versione: 1,
      });

      await apply([
        {
          tipo: 'STOCK_BLOCK',
          idArticolo: articles.serial,
          idUnitaProdotto: unit,
          quantita: 1,
          idUbicazioneDa: loc.shelfA,
          idUbicazioneA: loc.quarantine,
          statoDa: 'disponibile',
          statoA: 'bloccato',
          motivoBlocco: 'NON_FUNZIONANTE',
        },
      ]);

      expect(await unitRow(unit)).toMatchObject({
        id_ubicazione: loc.quarantine,
        stato_stock: 'bloccato',
        motivo_blocco: 'NON_FUNZIONANTE',
        versione: 2,
      });
      expect(await balanceOf(fx.db, articles.serial, loc.quarantine, 'bloccato')).toBe(1);
      const movement = await fx.db
        .selectFrom('MOVIMENTO_STOCK')
        .select('id_unita_prodotto')
        .where('tipo', '=', 'STOCK_BLOCK')
        .executeTakeFirstOrThrow();
      expect(movement.id_unita_prodotto).toBe(unit);
    });

    it('serial: an outbound takes the unit out of stock', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });

      await apply([
        {
          tipo: 'OUTBOUND',
          idArticolo: fx.articles.serial,
          idUnitaProdotto: unit,
          quantita: 1,
          idUbicazioneDa: fx.locations.shelfA,
          statoDa: 'disponibile',
        },
      ]);

      expect(await unitRow(unit)).toMatchObject({
        presenza: 'uscito',
        id_ubicazione: null,
        id_sede: null,
        stato_stock: null,
        versione: 2,
      });
    });

    it('a unit on a quantity-managed article → ERRORE_VALIDAZIONE', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);

      const code = await failureCode([
        { ...adjustIn(1, fx.locations.shelfA), idUnitaProdotto: unit },
      ]);

      expect(code).toBe('ERRORE_VALIDAZIONE');
    });

    it('serial: quantity other than 1 → ERRORE_VALIDAZIONE', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);

      const code = await failureCode([
        {
          tipo: 'ADJUSTMENT_IN',
          idArticolo: fx.articles.serial,
          idUnitaProdotto: unit,
          quantita: 2,
          idUbicazioneA: fx.locations.shelfA,
          statoA: 'disponibile',
        },
      ]);

      expect(code).toBe('ERRORE_VALIDAZIONE');
    });

    it('serial: a unit not in the source location and state → ESEMPLARE_NON_TROVATO', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });

      const code = await failureCode([
        {
          tipo: 'TRANSFER',
          idArticolo: fx.articles.serial,
          idUnitaProdotto: unit,
          quantita: 1,
          idUbicazioneDa: fx.locations.shelfB,
          idUbicazioneA: fx.locations.receiving,
          statoDa: 'disponibile',
          statoA: 'disponibile',
        },
      ]);

      expect(code).toBe('ESEMPLARE_NON_TROVATO');
    });

    it('serial: unknown unit → ESEMPLARE_NON_TROVATO', async () => {
      const code = await failureCode([
        {
          tipo: 'ADJUSTMENT_IN',
          idArticolo: fx.articles.serial,
          idUnitaProdotto: 9999,
          quantita: 1,
          idUbicazioneA: fx.locations.shelfA,
          statoA: 'disponibile',
        },
      ]);

      expect(code).toBe('ESEMPLARE_NON_TROVATO');
    });

    it('serial: a unit already in stock cannot enter again', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });

      const code = await failureCode([
        {
          tipo: 'ADJUSTMENT_IN',
          idArticolo: fx.articles.serial,
          idUnitaProdotto: unit,
          quantita: 1,
          idUbicazioneA: fx.locations.shelfB,
          statoA: 'disponibile',
        },
      ]);

      expect(code).toBe('TRANSIZIONE_NON_AMMESSA');
    });

    it('serial: stale version → CONFLITTO_VERSIONE', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });
      const before = await countMovements();

      const code = await failureCode([
        {
          tipo: 'TRANSFER',
          idArticolo: fx.articles.serial,
          idUnitaProdotto: unit,
          versioneUnita: 0,
          quantita: 1,
          idUbicazioneDa: fx.locations.shelfA,
          idUbicazioneA: fx.locations.shelfB,
          statoDa: 'disponibile',
          statoA: 'disponibile',
        },
      ]);

      expect(code).toBe('CONFLITTO_VERSIONE');
      expect(await countMovements()).toBe(before);
      expect(await unitRow(unit)).toMatchObject({
        id_ubicazione: fx.locations.shelfA,
        versione: 1,
      });
    });
  });
});
