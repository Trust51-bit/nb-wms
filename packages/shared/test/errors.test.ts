import { describe, expect, it } from 'vitest';
import { DomainError, ERROR_CODES } from '../src/index.js';

describe('DomainError', () => {
  it('carries code, fields and details', () => {
    const error = new DomainError('SALDO_INSUFFICIENTE', 'Saldo insufficiente', {
      fields: { quantita: 'troppo alta' },
      details: { disponibile: 1 },
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('SALDO_INSUFFICIENTE');
    expect(error.message).toBe('Saldo insufficiente');
    expect(error.fields).toEqual({ quantita: 'troppo alta' });
    expect(error.details).toEqual({ disponibile: 1 });
  });

  it('lists every code as its own key', () => {
    for (const [key, value] of Object.entries(ERROR_CODES)) {
      expect(value).toBe(key);
    }
    expect(Object.keys(ERROR_CODES)).toContain('IMPORT_NON_VALIDO');
  });
});
