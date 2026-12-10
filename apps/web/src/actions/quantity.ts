import { testi } from '../testi.js';

const MAX_QUANTITY = 1_000_000_000;
const MAX_DECIMALS = 3;
const DECIMAL_NOISE = 1e-7;
const DECIMAL_NUMBER = /^\d+(?:[.,]\d+)?$/;

export type QuantityResult = { ok: true; value: number } | { ok: false; message: string };

/**
 * Client-side check of a quantity typed by the user: greater than 0, at most 3 decimals, at most
 * 1e9, whole for serial articles. The comma is accepted as decimal separator. The server stays
 * authoritative; this only spares the round trip and gives a message next to the field.
 */
export function parseQuantity(text: string, options: { serial?: boolean } = {}): QuantityResult {
  const t = testi.azioni.errori;
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, message: t.quantitaMancante };
  if (!DECIMAL_NUMBER.test(trimmed)) return { ok: false, message: t.quantitaNonValida };
  const value = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) return { ok: false, message: t.quantitaPositiva };
  if (value > MAX_QUANTITY) return { ok: false, message: t.quantitaTroppoGrande };
  const scale = 10 ** MAX_DECIMALS;
  if (Math.abs(Math.round(value * scale) / scale - value) > DECIMAL_NOISE) {
    return { ok: false, message: t.quantitaDecimali };
  }
  if (options.serial === true && !Number.isInteger(value)) {
    return { ok: false, message: t.quantitaIntera };
  }
  return { ok: true, value };
}
