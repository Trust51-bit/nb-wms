import { DomainError } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyMovements,
  inverseOf,
  type MovementInput,
  validateReversal,
} from '../../src/index.js';
import { balanceOf, createFixture, type Fixture, seedStock } from '../fixtures.js';

describe('inverseOf', () => {
  const base = { idArticolo: 1, quantita: 2 };

  it('swaps entries and exits', () => {
    expect(inverseOf({ ...base, tipo: 'INBOUND', idUbicazioneA: 5, statoA: 'controllo' })).toEqual({
      ...base,
      tipo: 'OUTBOUND',
      idUbicazioneDa: 5,
      statoDa: 'controllo',
    });
    expect(
      inverseOf({ ...base, tipo: 'ADJUSTMENT_OUT', idUbicazioneDa: 5, statoDa: 'bloccato' }),
    ).toEqual({ ...base, tipo: 'ADJUSTMENT_IN', idUbicazioneA: 5, statoA: 'bloccato' });
  });

  it('keeps the causale and swaps source and destination for transfers, blocks, releases', () => {
    expect(
      inverseOf({
        ...base,
        tipo: 'STOCK_RELEASE',
        idUnitaProdotto: 9,
        idUbicazioneDa: 5,
        idUbicazioneA: 5,
        statoDa: 'bloccato',
        statoA: 'disponibile',
      }),
    ).toEqual({
      ...base,
      tipo: 'STOCK_RELEASE',
      idUnitaProdotto: 9,
      idUbicazioneDa: 5,
      idUbicazioneA: 5,
      statoDa: 'disponibile',
      statoA: 'bloccato',
    });
  });
});

describe('validateReversal', () => {
  const release: MovementInput = {
    tipo: 'STOCK_RELEASE',
    idArticolo: 1,
    quantita: 2,
    idUbicazioneDa: 5,
    statoDa: 'bloccato',
    statoA: 'disponibile',
  };

  function codeOf(fn: () => unknown): string {
    try {
      fn();
      return 'OK';
    } catch (error) {
      return error instanceof DomainError ? error.code : 'NOT_A_DOMAIN_ERROR';
    }
  }

  it('stock going back to bloccato needs a block reason', () => {
    const inverse = { ...inverseOf(release), idMovimentoStornato: 1 };

    expect(codeOf(() => validateReversal(inverse, release))).toBe('TRANSIZIONE_NON_AMMESSA');
    expect(
      codeOf(() => validateReversal({ ...inverse, motivoBlocco: 'QUARANTENA' }, release)),
    ).toBe('OK');
  });
});

describe('applyMovements with idMovimentoStornato', () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await createFixture();
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  function apply(movements: MovementInput[], idempotencyKey: string) {
    const ctx = { actor: fx.actor, origin: 'ui' as const, idempotencyKey };
    return fx.db.transaction().execute((trx) => applyMovements(trx, ctx, movements));
  }

  async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
      return 'OK';
    } catch (error) {
      return error instanceof DomainError ? error.code : `NOT_A_DOMAIN_ERROR: ${String(error)}`;
    }
  }

  async function transfer(): Promise<number> {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 5,
    });
    const { movementIds } = await apply(
      [
        {
          tipo: 'TRANSFER',
          idArticolo: fx.articles.bulk,
          quantita: 3,
          idUbicazioneDa: fx.locations.shelfA,
          idUbicazioneA: fx.locations.shelfB,
          statoDa: 'disponibile',
        },
      ],
      'move',
    );
    return movementIds[0] ?? 0;
  }

  const reversalOf = (id: number, overrides: Partial<MovementInput> = {}): MovementInput => ({
    tipo: 'TRANSFER',
    idArticolo: fx.articles.bulk,
    quantita: 3,
    idUbicazioneDa: fx.locations.shelfB,
    idUbicazioneA: fx.locations.shelfA,
    statoDa: 'disponibile',
    statoA: 'disponibile',
    idMovimentoStornato: id,
    ...overrides,
  });

  it('R-20 accepts the exact inverse', async () => {
    const id = await transfer();

    expect(await codeOf(apply([reversalOf(id)], 'rev'))).toBe('OK');
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(5);
  });

  it('R-20 rejects a reversal that is not the exact inverse', async () => {
    const id = await transfer();

    expect(await codeOf(apply([reversalOf(id, { quantita: 2 })], 'rev'))).toBe(
      'TRANSIZIONE_NON_AMMESSA',
    );
    expect(
      await codeOf(apply([reversalOf(id, { idUbicazioneA: fx.locations.quarantine })], 'rev')),
    ).toBe('TRANSIZIONE_NON_AMMESSA');
  });

  it('rejects unknown, already reversed and reversal-of-reversal targets', async () => {
    const id = await transfer();
    expect(await codeOf(apply([reversalOf(9999)], 'r0'))).toBe('NON_TROVATO');
    const { movementIds } = await apply([reversalOf(id)], 'r1');

    expect(await codeOf(apply([reversalOf(id)], 'r2'))).toBe('GIA_STORNATO');
    const reversalId = movementIds[0] ?? 0;
    const again = reversalOf(reversalId, {
      idUbicazioneDa: fx.locations.shelfA,
      idUbicazioneA: fx.locations.shelfB,
    });
    expect(await codeOf(apply([again], 'r3'))).toBe('STORNO_DI_STORNO');
  });
});
