import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReverseMovement, reconcileBalances } from '../../src/index.js';
import { run } from '../commands/helpers.js';
import { createFixture, type Fixture, seedStock } from '../fixtures.js';

describe('reconcileBalances', () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await createFixture();
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  const seed = (quantita: number) =>
    seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita,
    });

  const divergences = () =>
    fx.db.selectFrom('ANOMALIA').selectAll().where('tipo', '=', 'SALDO_DIVERGENTE').execute();

  it('opens nothing when balances match the ledger', async () => {
    await seed(10);

    const report = await reconcileBalances(fx.db);

    expect(report).toEqual({ checked: 1, divergent: [] });
    expect(await divergences()).toHaveLength(0);
  });

  it('includes reversals in the recomputation', async () => {
    await seed(10);
    const movement = await fx.db
      .selectFrom('MOVIMENTO_STOCK')
      .select('id_movimento')
      .executeTakeFirstOrThrow();
    await run(fx, { ...fx.actor, role: 'amministratore' }, ReverseMovement, {
      id_movimento: movement.id_movimento,
      motivo: 'errore di carico',
    });

    const report = await reconcileBalances(fx.db);

    expect(report.divergent).toEqual([]);
  });

  it('S22 a balance altered by hand is detected as SALDO_DIVERGENTE', async () => {
    await seed(10);
    fx.handle.raw.exec(
      `UPDATE SALDO_STOCK SET quantita = 7 WHERE id_articolo = ${fx.articles.bulk}`,
    );

    const report = await reconcileBalances(fx.db);

    expect(report.divergent).toEqual([
      {
        idArticolo: fx.articles.bulk,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        saldo: 7,
        atteso: 10,
      },
    ]);
    const anomalies = await divergences();
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]).toMatchObject({ id_sede: fx.siteId, stato: 'aperta' });
    expect(anomalies[0]?.descrizione).toContain('VITI-M4');
    expect(anomalies[0]?.descrizione).toContain('A-01-01');
    const balance = await fx.db
      .selectFrom('SALDO_STOCK')
      .select('quantita')
      .executeTakeFirstOrThrow();
    expect(balance.quantita).toBe(7);
  });

  it('detects a balance row with no movements and a missing balance row', async () => {
    await seed(5);
    fx.handle.raw.exec(
      `INSERT INTO SALDO_STOCK (id_articolo, id_ubicazione, stato_stock, quantita)
       VALUES (${fx.articles.serial}, ${fx.locations.shelfB}, 'controllo', 2)`,
    );
    fx.handle.raw.exec(`DELETE FROM SALDO_STOCK WHERE id_articolo = ${fx.articles.bulk}`);

    const report = await reconcileBalances(fx.db);

    expect(report.divergent).toHaveLength(2);
    expect(report.divergent).toContainEqual(
      expect.objectContaining({ idArticolo: fx.articles.bulk, saldo: 0, atteso: 5 }),
    );
    expect(report.divergent).toContainEqual(
      expect.objectContaining({ idArticolo: fx.articles.serial, saldo: 2, atteso: 0 }),
    );
    expect(await divergences()).toHaveLength(2);
  });
});
