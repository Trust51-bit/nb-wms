import { describe, expect, it } from 'vitest';
import { InvalidCodeError, MAX_CODE_LENGTH, normalizeCode } from '../src/index.js';

describe('C-27 normalizeCode', () => {
  it('C-27 trims and uppercases a serial', () => {
    expect(normalizeCode('  sn-abc123 ')).toBe('SN-ABC123');
  });

  it('C-27 uppercases an internal barcode', () => {
    expect(normalizeCode('nb0000123')).toBe('NB0000123');
  });

  it('C-27 preserves the GS1 group separator', () => {
    expect(normalizeCode('01abc\u001d21x')).toBe('01ABC\u001d21X');
  });

  it('C-27 keeps characters whose uppercase changes length', () => {
    expect(normalizeCode('aß')).toBe('Aß');
  });

  it('C-27 strips control characters at the ends', () => {
    expect(normalizeCode('\r\nabc\t')).toBe('ABC');
  });

  it('C-27 rejects control characters inside the code', () => {
    expect(() => normalizeCode('a\tb')).toThrow(InvalidCodeError);
  });

  it.each(['', '   '])('C-27 rejects an empty code (%j)', (raw) => {
    expect(() => normalizeCode(raw)).toThrow(new InvalidCodeError('Codice vuoto'));
  });

  it('T-07 accepts a code of exactly the maximum length', () => {
    expect(normalizeCode('a'.repeat(MAX_CODE_LENGTH))).toBe('A'.repeat(MAX_CODE_LENGTH));
  });

  it('T-07 accepts a maximum-length code surrounded by spaces', () => {
    expect(normalizeCode(`  ${'a'.repeat(MAX_CODE_LENGTH)}  `)).toHaveLength(MAX_CODE_LENGTH);
  });

  it('T-07 rejects a code one character too long', () => {
    expect(() => normalizeCode('a'.repeat(MAX_CODE_LENGTH + 1))).toThrow(
      new InvalidCodeError(`Codice troppo lungo: massimo ${MAX_CODE_LENGTH} caratteri`),
    );
  });

  it('T-07 rejects a 10-million-character code at once, without running out of memory', () => {
    const started = performance.now();
    expect(() => normalizeCode('a'.repeat(10_000_000))).toThrow(InvalidCodeError);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it.each([null, undefined, 123, {}])('rejects a value that is not text (%j)', (raw) => {
    expect(() => normalizeCode(raw as unknown as string)).toThrow(
      new InvalidCodeError('Il codice deve essere un testo'),
    );
  });
});
