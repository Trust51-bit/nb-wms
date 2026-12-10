import { describe, expect, it } from 'vitest';
import { parseQuantity } from '../src/actions/quantity.js';

describe('parseQuantity', () => {
  it.each([
    ['5', 5],
    ['1,5', 1.5],
    ['1.25', 1.25],
    ['0,001', 0.001],
    ['1000000000', 1_000_000_000],
    ['  7  ', 7],
    ['2,500', 2.5],
  ])('accepts %s', (text, value) => {
    expect(parseQuantity(text)).toEqual({ ok: true, value });
  });

  it.each([
    ['', 'Indica la quantità.'],
    ['   ', 'Indica la quantità.'],
    ['abc', 'Quantità non valida: usa solo cifre e, se serve, la virgola.'],
    ['1e3', 'Quantità non valida: usa solo cifre e, se serve, la virgola.'],
    ['-2', 'Quantità non valida: usa solo cifre e, se serve, la virgola.'],
    ['1,2,3', 'Quantità non valida: usa solo cifre e, se serve, la virgola.'],
    ['0', 'La quantità deve essere maggiore di zero.'],
    ['0,000', 'La quantità deve essere maggiore di zero.'],
    ['1,2345', 'Al massimo 3 decimali.'],
    ['1000000001', 'La quantità massima è 1.000.000.000.'],
  ])('rejects %j', (text, message) => {
    expect(parseQuantity(text)).toEqual({ ok: false, message });
  });

  it('requires whole numbers for serial articles', () => {
    expect(parseQuantity('2', { serial: true })).toEqual({ ok: true, value: 2 });
    expect(parseQuantity('1,5', { serial: true })).toEqual({
      ok: false,
      message: 'Per un articolo a seriale la quantità è un numero intero.',
    });
  });
});
