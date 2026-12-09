import { DomainError } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReleaseReservation, Reserve } from '../../src/index.js';
import { createFixture, createOrder, createUnit, type Fixture, seedStock } from '../fixtures.js';
import { availability, failure, run, stockEvents } from './helpers.js';

describe('reservation commands', () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await createFixture();
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  const seedBulk = (
    quantita: number,
    idUbicazione: number,
    stato: 'controllo' | 'disponibile' = 'disponibile',
  ) => seedStock(fx, { idArticolo: fx.articles.bulk, idUbicazione, stato, quantita });

  const reserveBulk = (quantita: number, extra: Record<string, unknown> = {}) =>
    run(fx, fx.actor, Reserve, {
      id_articolo: fx.articles.bulk,
      id_sede: fx.siteId,
      quantita,
      ...extra,
    });

  async function seedSerialUnit(idUbicazione: number): Promise<number> {
    const unit = await createUnit(fx.db, fx.articles.serial);
    await seedStock(fx, {
      idArticolo: fx.articles.serial,
      idUbicazione,
      stato: 'disponibile',
      quantita: 1,
      idUnitaProdotto: unit,
    });
    return unit;
  }

  const reserveUnit = (unit: number, quantita = 1) =>
    run(fx, fx.actor, Reserve, {
      id_articolo: fx.articles.serial,
      id_sede: fx.siteId,
      quantita,
      id_unita_prodotto: unit,
    });

  describe('Reserve', () => {
    it('R-22 reserve only from free available stock of the same site', async () => {
      await seedBulk(5, fx.locations.shelfA);
      await seedBulk(3, fx.locations.receiving, 'controllo');
      await seedBulk(10, fx.locations.otherSite);
      const idOrdine = await createOrder(fx, 'ORD-0001');
      const eventsBefore = await stockEvents(fx);

      const result = await reserveBulk(5, { id_ordine_cliente: idOrdine });

      const row = await fx.db
        .selectFrom('RISERVA')
        .selectAll()
        .where('id_riserva', '=', result.id_riserva)
        .executeTakeFirstOrThrow();
      expect(row).toMatchObject({
        id_articolo: fx.articles.bulk,
        id_sede: fx.siteId,
        quantita: 5,
        id_ordine_cliente: idOrdine,
        stato: 'attiva',
        creato_da: fx.technicianId,
      });
      expect(await availability(fx, fx.articles.bulk, fx.siteId)).toMatchObject({
        riservata: 5,
        libera: 0,
      });
      expect(await stockEvents(fx)).toBe(eventsBefore + 1);
      const error = await failure(reserveBulk(1));
      expect(error.code).toBe('RISERVA_OLTRE_DISPONIBILE');
    });

    it('R-22 reservation beyond free → RISERVA_OLTRE_DISPONIBILE', async () => {
      await seedBulk(5, fx.locations.shelfA);
      await reserveBulk(2);

      const error = await failure(reserveBulk(3.5));

      expect(error.code).toBe('RISERVA_OLTRE_DISPONIBILE');
      expect(await availability(fx, fx.articles.bulk, fx.siteId)).toMatchObject({ libera: 3 });
    });

    it('R-22 nothing in stock → RISERVA_OLTRE_DISPONIBILE', async () => {
      const error = await failure(reserveBulk(1));

      expect(error.code).toBe('RISERVA_OLTRE_DISPONIBILE');
    });

    it('R-22 two concurrent reservations for the last free unit: one wins', async () => {
      await seedBulk(1, fx.locations.shelfA);

      const outcomes = await Promise.allSettled([reserveBulk(1), reserveBulk(1)]);

      const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
      const rejected = outcomes.filter((o) => o.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const reason = rejected[0]?.status === 'rejected' ? rejected[0].reason : undefined;
      expect(reason).toBeInstanceOf(DomainError);
      expect((reason as DomainError).code).toBe('RISERVA_OLTRE_DISPONIBILE');
      expect(await availability(fx, fx.articles.bulk, fx.siteId)).toMatchObject({ libera: 0 });
    });

    it('reserves a specific serial unit', async () => {
      const unit = await seedSerialUnit(fx.locations.shelfA);

      const result = await reserveUnit(unit);

      const row = await fx.db
        .selectFrom('RISERVA')
        .select(['id_unita_prodotto', 'quantita'])
        .where('id_riserva', '=', result.id_riserva)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({ id_unita_prodotto: unit, quantita: 1 });
    });

    it('riserva su esemplare inesistente → ESEMPLARE_NON_TROVATO', async () => {
      await seedSerialUnit(fx.locations.shelfA);

      const error = await failure(reserveUnit(9999));

      expect(error.code).toBe('ESEMPLARE_NON_TROVATO');
    });

    it('a unit of another article → ESEMPLARE_NON_TROVATO', async () => {
      const unit = await seedSerialUnit(fx.locations.shelfA);
      await seedBulk(5, fx.locations.shelfA);

      const error = await failure(reserveBulk(1, { id_unita_prodotto: unit }));

      expect(error.code).toBe('ESEMPLARE_NON_TROVATO');
    });

    it('a unit already reserved → RISERVA_OLTRE_DISPONIBILE', async () => {
      const unit = await seedSerialUnit(fx.locations.shelfA);
      await seedSerialUnit(fx.locations.shelfA);
      await reserveUnit(unit);

      const error = await failure(reserveUnit(unit));

      expect(error.code).toBe('RISERVA_OLTRE_DISPONIBILE');
    });

    it('a unit in another site → RISERVA_OLTRE_DISPONIBILE', async () => {
      await seedSerialUnit(fx.locations.shelfA);
      const elsewhere = await seedSerialUnit(fx.locations.otherSite);

      const error = await failure(reserveUnit(elsewhere));

      expect(error.code).toBe('RISERVA_OLTRE_DISPONIBILE');
    });

    it('a unit is reserved with quantity 1', async () => {
      const unit = await seedSerialUnit(fx.locations.shelfA);
      await seedSerialUnit(fx.locations.shelfA);

      const error = await failure(reserveUnit(unit, 2));

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('quantita');
    });

    it('a serial article is reserved in whole units', async () => {
      await seedSerialUnit(fx.locations.shelfA);
      await seedSerialUnit(fx.locations.shelfA);

      const error = await failure(
        run(fx, fx.actor, Reserve, {
          id_articolo: fx.articles.serial,
          id_sede: fx.siteId,
          quantita: 1.5,
        }),
      );
      const whole = await run(fx, fx.actor, Reserve, {
        id_articolo: fx.articles.serial,
        id_sede: fx.siteId,
        quantita: 2,
      });

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty('quantita');
      expect(whole.stato).toBe('attiva');
    });

    it('an unknown order → RIFERIMENTO_MANCANTE', async () => {
      await seedBulk(5, fx.locations.shelfA);

      const error = await failure(reserveBulk(1, { id_ordine_cliente: 9999 }));

      expect(error.code).toBe('RIFERIMENTO_MANCANTE');
      expect(error.fields).toHaveProperty('id_ordine_cliente');
    });
  });

  describe('Reserve on cancelled orders', () => {
    it('refuses an order in stato annullato with an Italian message', async () => {
      await seedBulk(5, fx.locations.shelfA);
      const order = await createOrder(fx, 'OC-ANN');
      await fx.db
        .updateTable('ORDINE_CLIENTE')
        .set({ stato: 'annullato' })
        .where('id_ordine', '=', order)
        .execute();

      const error = await failure(reserveBulk(1, { id_ordine_cliente: order }));

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields?.id_ordine_cliente).toMatch(/annullato/);
      expect(await fx.db.selectFrom('RISERVA').select('id_riserva').execute()).toHaveLength(0);
    });

    it('still reserves against a confirmed order', async () => {
      await seedBulk(5, fx.locations.shelfA);
      const order = await createOrder(fx, 'OC-OK');
      await reserveBulk(1, { id_ordine_cliente: order });
    });
  });

  describe('ReleaseReservation', () => {
    it('release → rilasciata', async () => {
      await seedBulk(5, fx.locations.shelfA);
      const { id_riserva } = await reserveBulk(4);
      const eventsBefore = await stockEvents(fx);

      const result = await run(fx, fx.actor, ReleaseReservation, { id_riserva });

      expect(result).toEqual({ id_riserva, stato: 'rilasciata' });
      const row = await fx.db
        .selectFrom('RISERVA')
        .select(['stato', 'chiuso_il'])
        .where('id_riserva', '=', id_riserva)
        .executeTakeFirstOrThrow();
      expect(row.stato).toBe('rilasciata');
      expect(row.chiuso_il).not.toBeNull();
      expect(await availability(fx, fx.articles.bulk, fx.siteId)).toMatchObject({ libera: 5 });
      expect(await stockEvents(fx)).toBe(eventsBefore + 1);
    });

    it('release twice → RISERVA_NON_ATTIVA', async () => {
      await seedBulk(5, fx.locations.shelfA);
      const { id_riserva } = await reserveBulk(4);
      await run(fx, fx.actor, ReleaseReservation, { id_riserva });

      const error = await failure(run(fx, fx.actor, ReleaseReservation, { id_riserva }));

      expect(error.code).toBe('RISERVA_NON_ATTIVA');
    });

    it('unknown reservation → NON_TROVATO', async () => {
      const error = await failure(run(fx, fx.actor, ReleaseReservation, { id_riserva: 9999 }));

      expect(error.code).toBe('NON_TROVATO');
    });
  });
});
