import type { Actor } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdjustAuthorized,
  BlockStock,
  MoveStock,
  ReleaseStock,
  Reserve,
  ReverseMovement,
} from '../../src/index.js';
import {
  balanceOf,
  createActor,
  createFixture,
  createOrder,
  createUnit,
  type Fixture,
  seedStock,
} from '../fixtures.js';
import { anomalies, failure, movement, run, stockEvents } from './helpers.js';

describe('stock commands', () => {
  let fx: Fixture;
  let admin: Actor;

  beforeEach(async () => {
    fx = await createFixture();
    admin = await createActor(fx, 'amministratore');
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  const seedBulk = (quantita: number, idUbicazione = fx.locations.shelfA) =>
    seedStock(fx, { idArticolo: fx.articles.bulk, idUbicazione, stato: 'disponibile', quantita });

  const bulkAt = (idUbicazione: number, stato: 'controllo' | 'disponibile' | 'bloccato') =>
    balanceOf(fx.db, fx.articles.bulk, idUbicazione, stato);

  const unitRow = (id: number) =>
    fx.db
      .selectFrom('UNITA_PRODOTTO')
      .selectAll()
      .where('id_unita_prodotto', '=', id)
      .executeTakeFirstOrThrow();

  const blockInput = (quantita: number, nota = 'Imballo rovinato') => ({
    id_articolo: fx.articles.bulk,
    quantita,
    id_ubicazione: fx.locations.shelfA,
    stato_da: 'disponibile',
    motivo_blocco: 'DANNEGGIATO',
    nota,
  });

  const adjustInput = (tipo: 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT', quantita: number) => ({
    tipo,
    id_articolo: fx.articles.bulk,
    quantita,
    id_ubicazione: fx.locations.shelfA,
    stato: 'disponibile',
    motivo: 'Giacenza iniziale',
  });

  const moveInput = (quantita: number, idUbicazioneA = fx.locations.shelfB) => ({
    id_articolo: fx.articles.bulk,
    quantita,
    id_ubicazione_da: fx.locations.shelfA,
    id_ubicazione_a: idUbicazioneA,
    stato: 'disponibile',
  });

  describe('MoveStock', () => {
    it('R-23 moves stock within the site keeping its state', async () => {
      await seedBulk(5);

      const result = await run(fx, fx.actor, MoveStock, moveInput(3));

      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(2);
      expect(await bulkAt(fx.locations.shelfB, 'disponibile')).toBe(3);
      expect(await movement(fx, result.id_movimento)).toMatchObject({
        tipo: 'TRANSFER',
        stato_da: 'disponibile',
        stato_a: 'disponibile',
        id_sede: fx.siteId,
      });
      expect(await stockEvents(fx)).toBe(1); // seeding bypasses the engine
    });

    it('R-23 rejects a transfer to another site', async () => {
      await seedBulk(5);

      const error = await failure(
        run(fx, fx.actor, MoveStock, moveInput(1, fx.locations.otherSite)),
      );

      expect(error.code).toBe('TRANSIZIONE_NON_AMMESSA');
    });

    it('moves a serial unit and its position', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });

      await run(fx, fx.actor, MoveStock, {
        id_articolo: fx.articles.serial,
        id_unita_prodotto: unit,
        quantita: 1,
        id_ubicazione_da: fx.locations.shelfA,
        id_ubicazione_a: fx.locations.shelfB,
        stato: 'disponibile',
      });

      expect(await unitRow(unit)).toMatchObject({ id_ubicazione: fx.locations.shelfB });
    });

    it('writes the audit event with the movement', async () => {
      await seedBulk(5);

      const result = await run(fx, fx.actor, MoveStock, moveInput(1));

      const audit = await fx.db
        .selectFrom('AUDIT_EVENTO')
        .selectAll()
        .where('azione', '=', 'MoveStock')
        .executeTakeFirstOrThrow();
      expect(audit).toMatchObject({ entita: 'MOVIMENTO_STOCK', id_entita: result.id_movimento });
    });
  });

  describe('BlockStock and ReleaseStock', () => {
    it('blocks stock in place with reason and note', async () => {
      await seedBulk(5);

      const result = await run(fx, fx.actor, BlockStock, blockInput(2));

      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(3);
      expect(await bulkAt(fx.locations.shelfA, 'bloccato')).toBe(2);
      expect(await movement(fx, result.id_movimento)).toMatchObject({
        tipo: 'STOCK_BLOCK',
        motivo_blocco: 'DANNEGGIATO',
        nota: 'Imballo rovinato',
      });
    });

    it('requires a note of at least 3 characters', async () => {
      await seedBulk(5);

      const error = await failure(run(fx, fx.actor, BlockStock, blockInput(2, ' ab ')));

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('nota');
    });

    it('releases blocked stock to available', async () => {
      await seedBulk(5);
      await run(fx, fx.actor, BlockStock, blockInput(2));

      const result = await run(fx, fx.actor, ReleaseStock, {
        id_articolo: fx.articles.bulk,
        quantita: 2,
        id_ubicazione: fx.locations.shelfA,
        stato_da: 'bloccato',
      });

      expect(await bulkAt(fx.locations.shelfA, 'bloccato')).toBe(0);
      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(5);
      expect((await movement(fx, result.id_movimento)).tipo).toBe('STOCK_RELEASE');
    });
  });

  describe('AdjustAuthorized', () => {
    it('adjusts stock in and out, motivo as note', async () => {
      const added = await run(fx, admin, AdjustAuthorized, adjustInput('ADJUSTMENT_IN', 4));
      await run(fx, admin, AdjustAuthorized, adjustInput('ADJUSTMENT_OUT', 1));

      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(3);
      expect(await movement(fx, added.id_movimento)).toMatchObject({
        tipo: 'ADJUSTMENT_IN',
        nota: 'Giacenza iniziale',
      });
    });

    it('is only for amministratore', async () => {
      const error = await failure(
        run(fx, fx.actor, AdjustAuthorized, adjustInput('ADJUSTMENT_IN', 4)),
      );

      expect(error.code).toBe('NON_AUTORIZZATO');
    });

    it('adjusting into bloccato requires a block reason', async () => {
      const blockedIn = { ...adjustInput('ADJUSTMENT_IN', 4), stato: 'bloccato' };

      const error = await failure(run(fx, admin, AdjustAuthorized, blockedIn));
      const added = await run(fx, admin, AdjustAuthorized, {
        ...blockedIn,
        motivo_blocco: 'QUARANTENA',
      });

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('motivo_blocco');
      expect(await bulkAt(fx.locations.shelfA, 'bloccato')).toBe(4);
      expect((await movement(fx, added.id_movimento)).motivo_blocco).toBe('QUARANTENA');
    });

    it('requires a motivo', async () => {
      const error = await failure(
        run(fx, admin, AdjustAuthorized, { ...adjustInput('ADJUSTMENT_IN', 4), motivo: 'x' }),
      );

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('motivo');
    });
  });

  describe('ReverseMovement', () => {
    const reverse = (idMovimento: number, actor: Actor = admin) =>
      run(fx, actor, ReverseMovement, { id_movimento: idMovimento, motivo: 'Errore di battitura' });

    it('R-20 reverses a transfer in full with a linked opposite movement', async () => {
      await seedBulk(5);
      const moved = await run(fx, fx.actor, MoveStock, moveInput(3));

      const result = await reverse(moved.id_movimento);

      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(5);
      expect(await bulkAt(fx.locations.shelfB, 'disponibile')).toBe(0);
      expect(result.id_movimento_stornato).toBe(moved.id_movimento);
      expect(await movement(fx, result.id_movimento)).toMatchObject({
        tipo: 'TRANSFER',
        id_ubicazione_da: fx.locations.shelfB,
        id_ubicazione_a: fx.locations.shelfA,
        quantita: 3,
        id_movimento_stornato: moved.id_movimento,
        nota: 'Errore di battitura',
      });
    });

    it('reverses an ADJUSTMENT_IN with an ADJUSTMENT_OUT', async () => {
      const added = await run(fx, admin, AdjustAuthorized, adjustInput('ADJUSTMENT_IN', 4));

      const result = await reverse(added.id_movimento);

      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(0);
      expect((await movement(fx, result.id_movimento)).tipo).toBe('ADJUSTMENT_OUT');
    });

    it('reverses a block back to the original state', async () => {
      await seedBulk(5);
      const blocked = await run(fx, fx.actor, BlockStock, blockInput(2));

      const result = await reverse(blocked.id_movimento);

      expect(await bulkAt(fx.locations.shelfA, 'bloccato')).toBe(0);
      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(5);
      expect(await movement(fx, result.id_movimento)).toMatchObject({
        tipo: 'STOCK_BLOCK',
        stato_da: 'bloccato',
        stato_a: 'disponibile',
        motivo_blocco: null,
      });
    });

    const releaseBlocked = async (extra: Record<string, unknown> = {}) => {
      await seedStock(fx, {
        idArticolo: fx.articles.bulk,
        idUbicazione: fx.locations.shelfA,
        stato: 'bloccato',
        quantita: 2,
      });
      return run(fx, fx.actor, ReleaseStock, {
        id_articolo: fx.articles.bulk,
        quantita: 2,
        id_ubicazione: fx.locations.shelfA,
        stato_da: 'bloccato',
        ...extra,
      });
    };

    it('reversing a release restores bloccato with the given block reason', async () => {
      const released = await releaseBlocked();

      const result = await run(fx, admin, ReverseMovement, {
        id_movimento: released.id_movimento,
        motivo: 'Rilascio per errore',
        motivo_blocco: 'DANNEGGIATO',
      });

      expect(await bulkAt(fx.locations.shelfA, 'bloccato')).toBe(2);
      expect(await movement(fx, result.id_movimento)).toMatchObject({
        stato_a: 'bloccato',
        motivo_blocco: 'DANNEGGIATO',
      });
    });

    it('reversing a release without a block reason → ERRORE_VALIDAZIONE', async () => {
      const released = await releaseBlocked();

      const error = await failure(reverse(released.id_movimento));

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('motivo_blocco');
      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(2);
    });

    it('a block reason is refused when the stock does not go back to bloccato', async () => {
      await seedBulk(5);
      const moved = await run(fx, fx.actor, MoveStock, moveInput(3));

      const error = await failure(
        run(fx, admin, ReverseMovement, {
          id_movimento: moved.id_movimento,
          motivo: 'Errore',
          motivo_blocco: 'DANNEGGIATO',
        }),
      );

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('motivo_blocco');
    });

    it('reversing the release of a serial unit gives the unit back its block reason', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'bloccato',
        quantita: 1,
        idUnitaProdotto: unit,
      });
      const released = await run(fx, fx.actor, ReleaseStock, {
        id_articolo: fx.articles.serial,
        id_unita_prodotto: unit,
        quantita: 1,
        id_ubicazione: fx.locations.shelfA,
        stato_da: 'bloccato',
      });
      expect(await unitRow(unit)).toMatchObject({
        stato_stock: 'disponibile',
        motivo_blocco: null,
      });

      await run(fx, admin, ReverseMovement, {
        id_movimento: released.id_movimento,
        motivo: 'Rilascio per errore',
        motivo_blocco: 'NON_FUNZIONANTE',
      });

      expect(await unitRow(unit)).toMatchObject({
        stato_stock: 'bloccato',
        motivo_blocco: 'NON_FUNZIONANTE',
      });
    });

    it('moves a serial unit back', async () => {
      const unit = await createUnit(fx.db, fx.articles.serial);
      await seedStock(fx, {
        idArticolo: fx.articles.serial,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 1,
        idUnitaProdotto: unit,
      });
      const moved = await run(fx, fx.actor, MoveStock, {
        id_articolo: fx.articles.serial,
        id_unita_prodotto: unit,
        quantita: 1,
        id_ubicazione_da: fx.locations.shelfA,
        id_ubicazione_a: fx.locations.shelfB,
        stato: 'disponibile',
      });

      await reverse(moved.id_movimento);

      expect(await unitRow(unit)).toMatchObject({
        id_ubicazione: fx.locations.shelfA,
        stato_stock: 'disponibile',
      });
    });

    it('a movement is reversed only once: GIA_STORNATO', async () => {
      await seedBulk(5);
      const moved = await run(fx, fx.actor, MoveStock, moveInput(3));
      await reverse(moved.id_movimento);

      const error = await failure(reverse(moved.id_movimento));

      expect(error.code).toBe('GIA_STORNATO');
    });

    it('a reversal cannot be reversed: STORNO_DI_STORNO', async () => {
      await seedBulk(5);
      const moved = await run(fx, fx.actor, MoveStock, moveInput(3));
      const reversal = await reverse(moved.id_movimento);

      const error = await failure(reverse(reversal.id_movimento));

      expect(error.code).toBe('STORNO_DI_STORNO');
    });

    it('unknown movement: NON_TROVATO', async () => {
      const error = await failure(reverse(9999));

      expect(error.code).toBe('NON_TROVATO');
    });

    it('R-21 fails with SALDO_INSUFFICIENTE when the goods are gone', async () => {
      const added = await run(fx, admin, AdjustAuthorized, adjustInput('ADJUSTMENT_IN', 4));
      await run(fx, fx.actor, MoveStock, moveInput(4));

      const error = await failure(reverse(added.id_movimento));

      expect(error.code).toBe('SALDO_INSUFFICIENTE');
      expect(await bulkAt(fx.locations.shelfB, 'disponibile')).toBe(4);
    });

    it('is only for amministratore', async () => {
      await seedBulk(5);
      const moved = await run(fx, fx.actor, MoveStock, moveInput(3));

      const error = await failure(reverse(moved.id_movimento, fx.actor));

      expect(error.code).toBe('NON_AUTORIZZATO');
    });

    it('requires a motivo', async () => {
      const error = await failure(run(fx, admin, ReverseMovement, { id_movimento: 1, motivo: '' }));

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('motivo');
    });
  });

  describe('C-29 uncovered reservations', () => {
    async function reserveForOrder(quantita: number, codice = 'ORD-0001') {
      const idOrdine = await createOrder(fx, codice);
      await run(fx, fx.actor, Reserve, {
        id_articolo: fx.articles.bulk,
        id_sede: fx.siteId,
        quantita,
        id_ordine_cliente: idOrdine,
      });
      return idOrdine;
    }

    it('C-29 blocking reserved stock succeeds and opens RISERVA_SCOPERTA with the order', async () => {
      await seedBulk(5);
      await reserveForOrder(4);

      await run(fx, fx.actor, BlockStock, blockInput(3));

      expect(await bulkAt(fx.locations.shelfA, 'bloccato')).toBe(3);
      const opened = await anomalies(fx, 'RISERVA_SCOPERTA');
      expect(opened).toHaveLength(1);
      expect(opened[0]).toMatchObject({ id_sede: fx.siteId, stato: 'aperta', contesto: 'stock' });
      expect(opened[0]?.descrizione).toContain('VITI-M4');
      expect(opened[0]?.descrizione).toContain('Centrale');
      expect(opened[0]?.descrizione).toContain('scoperta 2');
      expect(opened[0]?.descrizione).toContain('ORD-0001');
      // order codes only: the interface shows this text, so no raw database ids
      expect(opened[0]?.descrizione).not.toMatch(/\bid\s*\d/);
      const riserve = await fx.db.selectFrom('RISERVA').select(['stato', 'quantita']).execute();
      expect(riserve).toEqual([{ stato: 'attiva', quantita: 4 }]);
    });

    it('C-29 adjust OUT below reserved opens RISERVA_SCOPERTA', async () => {
      await seedBulk(5);
      await reserveForOrder(4);

      await run(fx, admin, AdjustAuthorized, adjustInput('ADJUSTMENT_OUT', 2));

      expect(await bulkAt(fx.locations.shelfA, 'disponibile')).toBe(3);
      expect(await anomalies(fx, 'RISERVA_SCOPERTA')).toHaveLength(1);
    });

    it('C-29 reversing an entry below reserved opens RISERVA_SCOPERTA', async () => {
      const added = await run(fx, admin, AdjustAuthorized, adjustInput('ADJUSTMENT_IN', 5));
      await reserveForOrder(4);

      await run(fx, admin, ReverseMovement, { id_movimento: added.id_movimento, motivo: 'Errore' });

      expect(await anomalies(fx, 'RISERVA_SCOPERTA')).toHaveLength(1);
    });

    it('C-29 no anomaly while the reservation stays covered', async () => {
      await seedBulk(5);
      await reserveForOrder(3);

      await run(fx, fx.actor, BlockStock, blockInput(2));

      expect(await anomalies(fx, 'RISERVA_SCOPERTA')).toHaveLength(0);
    });
  });
});
