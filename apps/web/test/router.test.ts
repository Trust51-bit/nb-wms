import { describe, expect, it } from 'vitest';
import { parseRoute } from '../src/router.js';

describe('router', () => {
  it('router parses routes and params', () => {
    expect(parseRoute('#/accesso')).toEqual({ name: 'accesso', params: {} });
    expect(parseRoute('')).toEqual({ name: 'cruscotto', params: {} });
    expect(parseRoute('#/')).toEqual({ name: 'cruscotto', params: {} });
    expect(parseRoute('#/giacenze')).toEqual({ name: 'giacenze', params: {} });
    expect(parseRoute('#/anagrafiche/clienti')).toEqual({
      name: 'anagrafiche',
      params: { tipo: 'clienti' },
    });
    expect(parseRoute('#/sistema?x=1')).toEqual({ name: 'sistema', params: {} });
  });

  it('falls back to not-found for unknown paths', () => {
    expect(parseRoute('#/boh')).toEqual({ name: 'non-trovata', params: {} });
    expect(parseRoute('#/anagrafiche')).toEqual({ name: 'non-trovata', params: {} });
  });

  it('does not resolve names inherited from Object.prototype', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(parseRoute(`#/${name}`)).toEqual({ name: 'non-trovata', params: {} });
    }
  });

  it('survives a malformed percent escape', () => {
    expect(parseRoute('#/anagrafiche/%E0%A4%A')).toEqual({
      name: 'anagrafiche',
      params: { tipo: '%E0%A4%A' },
    });
  });
});
