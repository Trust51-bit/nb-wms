import { DomainError } from '@nbwms/shared';
import { describe, expect, it } from 'vitest';
import {
  balanceChanges,
  type MovementInput,
  nextQuantity,
  validateTransition,
} from '../../src/index.js';

const A = 10;
const B = 11;

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return 'OK';
  } catch (error) {
    return error instanceof DomainError ? error.code : 'NOT_A_DOMAIN_ERROR';
  }
}

const base = { idArticolo: 1, quantita: 2 };

const allowed: Array<[string, MovementInput]> = [
  [
    'ADJUSTMENT_IN to bloccato with a reason',
    {
      ...base,
      tipo: 'ADJUSTMENT_IN',
      idUbicazioneA: A,
      statoA: 'bloccato',
      motivoBlocco: 'QUARANTENA',
    },
  ],
  ['INBOUND to controllo', { ...base, tipo: 'INBOUND', idUbicazioneA: A, statoA: 'controllo' }],
  [
    'OUTBOUND from disponibile',
    { ...base, tipo: 'OUTBOUND', idUbicazioneDa: A, statoDa: 'disponibile' },
  ],
  [
    'TRANSFER between locations keeping the state',
    {
      ...base,
      tipo: 'TRANSFER',
      idUbicazioneDa: A,
      idUbicazioneA: B,
      statoDa: 'bloccato',
      statoA: 'bloccato',
    },
  ],
  [
    'STOCK_BLOCK in place with a reason',
    {
      ...base,
      tipo: 'STOCK_BLOCK',
      idUbicazioneDa: A,
      statoDa: 'disponibile',
      statoA: 'bloccato',
      motivoBlocco: 'DANNEGGIATO',
    },
  ],
  [
    'STOCK_BLOCK towards quarantine',
    {
      ...base,
      tipo: 'STOCK_BLOCK',
      idUbicazioneDa: A,
      idUbicazioneA: B,
      statoDa: 'controllo',
      statoA: 'bloccato',
      motivoBlocco: 'QUARANTENA',
    },
  ],
  [
    'STOCK_RELEASE from controllo',
    {
      ...base,
      tipo: 'STOCK_RELEASE',
      idUbicazioneDa: A,
      statoDa: 'controllo',
      statoA: 'disponibile',
    },
  ],
  [
    'STOCK_RELEASE from bloccato',
    {
      ...base,
      tipo: 'STOCK_RELEASE',
      idUbicazioneDa: A,
      statoDa: 'bloccato',
      statoA: 'disponibile',
    },
  ],
  [
    'ADJUSTMENT_IN to disponibile',
    { ...base, tipo: 'ADJUSTMENT_IN', idUbicazioneA: A, statoA: 'disponibile' },
  ],
  [
    'ADJUSTMENT_OUT from controllo',
    { ...base, tipo: 'ADJUSTMENT_OUT', idUbicazioneDa: A, statoDa: 'controllo' },
  ],
];

const forbidden: Array<[string, MovementInput]> = [
  [
    'ADJUSTMENT_IN to bloccato without reason',
    { ...base, tipo: 'ADJUSTMENT_IN', idUbicazioneA: A, statoA: 'bloccato' },
  ],
  [
    'INBOUND not to controllo',
    { ...base, tipo: 'INBOUND', idUbicazioneA: A, statoA: 'disponibile' },
  ],
  ['INBOUND without destination', { ...base, tipo: 'INBOUND', statoA: 'controllo' }],
  [
    'INBOUND with a source',
    { ...base, tipo: 'INBOUND', idUbicazioneDa: B, idUbicazioneA: A, statoA: 'controllo' },
  ],
  ['OUTBOUND without state', { ...base, tipo: 'OUTBOUND', idUbicazioneDa: A }],
  [
    'OUTBOUND with a destination',
    { ...base, tipo: 'OUTBOUND', idUbicazioneDa: A, idUbicazioneA: B, statoDa: 'disponibile' },
  ],
  [
    'TRANSFER changing the state',
    {
      ...base,
      tipo: 'TRANSFER',
      idUbicazioneDa: A,
      idUbicazioneA: B,
      statoDa: 'controllo',
      statoA: 'disponibile',
    },
  ],
  [
    'TRANSFER to the same location',
    {
      ...base,
      tipo: 'TRANSFER',
      idUbicazioneDa: A,
      idUbicazioneA: A,
      statoDa: 'disponibile',
      statoA: 'disponibile',
    },
  ],
  [
    'STOCK_BLOCK without reason',
    { ...base, tipo: 'STOCK_BLOCK', idUbicazioneDa: A, statoDa: 'disponibile', statoA: 'bloccato' },
  ],
  [
    'STOCK_BLOCK of already blocked stock',
    {
      ...base,
      tipo: 'STOCK_BLOCK',
      idUbicazioneDa: A,
      statoDa: 'bloccato',
      statoA: 'bloccato',
      motivoBlocco: 'ANOMALIA',
    },
  ],
  [
    'STOCK_RELEASE from disponibile',
    {
      ...base,
      tipo: 'STOCK_RELEASE',
      idUbicazioneDa: A,
      statoDa: 'disponibile',
      statoA: 'disponibile',
    },
  ],
  [
    'STOCK_RELEASE not to disponibile',
    { ...base, tipo: 'STOCK_RELEASE', idUbicazioneDa: A, statoDa: 'bloccato', statoA: 'controllo' },
  ],
  ['ADJUSTMENT_IN without state', { ...base, tipo: 'ADJUSTMENT_IN', idUbicazioneA: A }],
  ['ADJUSTMENT_OUT without source', { ...base, tipo: 'ADJUSTMENT_OUT', statoDa: 'disponibile' }],
  [
    'block reason on a non-blocked destination',
    {
      ...base,
      tipo: 'ADJUSTMENT_IN',
      idUbicazioneA: A,
      statoA: 'disponibile',
      motivoBlocco: 'ANOMALIA',
    },
  ],
];

describe('validateTransition', () => {
  it.each(allowed)('allows %s', (_name, movement) => {
    expect(codeOf(() => validateTransition(movement))).toBe('OK');
  });

  it.each(forbidden)('rejects %s with TRANSIZIONE_NON_AMMESSA', (_name, movement) => {
    expect(codeOf(() => validateTransition(movement))).toBe('TRANSIZIONE_NON_AMMESSA');
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.0001])(
    'rejects quantity %s with ERRORE_VALIDAZIONE',
    (quantita) => {
      const movement: MovementInput = {
        ...base,
        quantita,
        tipo: 'ADJUSTMENT_IN',
        idUbicazioneA: A,
        statoA: 'disponibile',
      };
      expect(codeOf(() => validateTransition(movement))).toBe('ERRORE_VALIDAZIONE');
    },
  );
});

describe('balanceChanges', () => {
  it('R-23 a transfer moves quantity between locations in the same state', () => {
    expect(
      balanceChanges({
        ...base,
        tipo: 'TRANSFER',
        idUbicazioneDa: A,
        idUbicazioneA: B,
        statoDa: 'disponibile',
        statoA: 'disponibile',
      }),
    ).toEqual([
      { idUbicazione: A, stato: 'disponibile', delta: -2 },
      { idUbicazione: B, stato: 'disponibile', delta: 2 },
    ]);
  });

  it('an in-place block moves quantity between states of the same location', () => {
    expect(
      balanceChanges({
        ...base,
        tipo: 'STOCK_BLOCK',
        idUbicazioneDa: A,
        statoDa: 'disponibile',
        statoA: 'bloccato',
        motivoBlocco: 'ANOMALIA',
      }),
    ).toEqual([
      { idUbicazione: A, stato: 'disponibile', delta: -2 },
      { idUbicazione: A, stato: 'bloccato', delta: 2 },
    ]);
  });

  it('an outbound only decreases the source', () => {
    expect(
      balanceChanges({ ...base, tipo: 'OUTBOUND', idUbicazioneDa: A, statoDa: 'controllo' }),
    ).toEqual([{ idUbicazione: A, stato: 'controllo', delta: -2 }]);
  });
});

describe('nextQuantity', () => {
  it('T-05 rounds to three decimals', () => {
    expect(nextQuantity(0.1, 0.2)).toBe(0.3);
  });

  it('R-21 rejects a negative result with SALDO_INSUFFICIENTE', () => {
    expect(codeOf(() => nextQuantity(1, -1.5))).toBe('SALDO_INSUFFICIENTE');
  });

  it('treats floating point noise around zero as zero', () => {
    expect(nextQuantity(0.3, -(0.1 + 0.2))).toBe(0);
  });
});
