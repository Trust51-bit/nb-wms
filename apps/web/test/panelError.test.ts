import { describe, expect, it } from 'vitest';
import { panelError } from '../src/actions/panelProps.js';

describe('panelError', () => {
  it('returns the general message untouched when every field is shown', () => {
    expect(
      panelError({ error: 'Dati non validi', fieldErrors: { quantita: 'x' } }, ['quantita']),
    ).toBe('Dati non validi');
  });

  it('appends field errors that no field displays, with Italian labels', () => {
    const text = panelError(
      {
        error: 'Dati non validi',
        fieldErrors: {
          quantita: 'x',
          id_unita_prodotto: 'Obbligatorio per gli articoli a seriale',
        },
      },
      ['quantita'],
    );
    expect(text).toBe('Dati non validi Esemplare: Obbligatorio per gli articoli a seriale');
  });

  it('falls back to the raw field name when there is no label', () => {
    expect(panelError({ error: 'No', fieldErrors: { strano: 'boh' } }, [])).toBe('No strano: boh');
  });

  it('is null when there is no error at all', () => {
    expect(panelError({ error: null, fieldErrors: {} }, [])).toBeNull();
  });

  it('shows leftovers even without a general message', () => {
    expect(panelError({ error: null, fieldErrors: { nota: 'corta' } }, [])).toBe('Nota: corta');
  });
});
