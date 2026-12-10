import { generatedLocationCodes } from '@nbwms/domain';
import { LOCATION_TYPES, MAX_LOCATIONS_PER_CALL as SERVER_MAX_ROWS } from '@nbwms/shared';
import { describe, expect, it } from 'vitest';
import {
  CSV_LOCATION_TYPES,
  generatedTotal,
  MAX_CSV_BYTES,
  MAX_LOCATIONS_PER_CALL,
  parseCsvPreview,
  previewGeneratedCodes,
} from '../src/locations.js';

const HEADER = 'codice;descrizione;tipo;zona;corsia;scaffale;livello;posizione';
const GOOD = 'A-01-01;Scaffale A;stoccaggio;A;01;01;1;1';

const sample = {
  zona: 'a',
  corsie: ['01', 'b'],
  scaffali: { da: 1, a: 12 },
  livelli: ['1', '2'],
  posizioni: ['x', 'y', 'z'],
};

describe('previewGeneratedCodes', () => {
  it('matches server for a sample', () => {
    const server = generatedLocationCodes({
      id_sede: 1,
      tipo: 'stoccaggio',
      ...sample,
    });
    expect(previewGeneratedCodes(sample)).toEqual(server.slice(0, 10));
    expect(previewGeneratedCodes(sample, 40)).toEqual(server.slice(0, 40));
    expect(generatedTotal(sample)).toBe(server.length);
  });

  it('ignores duplicate parts like the server', () => {
    const dup = { ...sample, corsie: ['01', '01', ' 01 '], posizioni: ['x'] };
    const server = generatedLocationCodes({ id_sede: 1, tipo: 'stoccaggio', ...dup });
    expect(previewGeneratedCodes(dup, 100)).toEqual(server.slice(0, 100));
    expect(generatedTotal(dup)).toBe(server.length);
  });

  it('is cheap for a huge request and empty for an empty one', () => {
    const huge = {
      ...sample,
      scaffali: { da: 1, a: 99 },
      corsie: Array.from({ length: 5000 }, (_, i) => `c${i}`),
    };
    expect(previewGeneratedCodes(huge)).toHaveLength(10);
    expect(generatedTotal(huge)).toBeGreaterThan(MAX_LOCATIONS_PER_CALL);
    expect(previewGeneratedCodes({ ...sample, corsie: [] })).toEqual([]);
    expect(generatedTotal({ ...sample, scaffali: { da: 5, a: 2 } })).toBe(0);
  });
});

describe('mirrored limits', () => {
  it('match the shared definitions', () => {
    expect(MAX_LOCATIONS_PER_CALL).toBe(SERVER_MAX_ROWS);
    expect([...CSV_LOCATION_TYPES]).toEqual([...LOCATION_TYPES]);
  });
});

describe('parseCsvPreview', () => {
  it('accepts a valid file', () => {
    const result = parseCsvPreview(`${HEADER}\n${GOOD}\n`);
    expect(result.errori).toEqual([]);
    expect(result.righe).toHaveLength(1);
    expect(result.righe[0]?.riga).toBe(2);
  });

  it('flags missing columns', () => {
    const result = parseCsvPreview(
      `${HEADER}\nA-01;Solo due colonne\n${GOOD.replace('A-01-01', 'B')}`,
    );
    expect(result.errori).toEqual([
      expect.objectContaining({ riga: 2, messaggio: expect.stringContaining('colonne') }),
    ]);
  });

  it('flags a missing or wrong header', () => {
    expect(parseCsvPreview(`codice;descrizione\n${GOOD}`).errori[0]).toMatchObject({ riga: 1 });
    expect(parseCsvPreview('').errori).toHaveLength(1);
    expect(parseCsvPreview(`${HEADER}\n`).errori[0]?.messaggio).toMatch(/solo l.intestazione/);
  });

  it('flags wrong separators, bad types, empty fields and duplicates, by file line', () => {
    const text = [
      HEADER,
      GOOD,
      '',
      GOOD,
      'X1,desc,stoccaggio,,,,,',
      'X2;;stoccaggio;;;;;',
      'X3;desc;magico;;;;;',
      ';desc;stoccaggio;;;;;',
    ].join('\n');
    const { errori } = parseCsvPreview(text);
    expect(errori.map((e) => e.riga)).toEqual([4, 5, 6, 7, 8]);
    expect(errori[0]?.messaggio).toMatch(/duplicato/);
  });

  it('handles BOM, CRLF and an uppercase header', () => {
    const text = `﻿${HEADER.toUpperCase()}\r\n${GOOD}\r\n`;
    expect(parseCsvPreview(text).errori).toEqual([]);
  });

  it('rejects binary data without scanning it', () => {
    const result = parseCsvPreview(`PK\u0003\u0004\u0000\u0000${'\u0001'.repeat(1000)}`);
    expect(result.errori).toHaveLength(1);
    expect(result.errori[0]?.messaggio).toMatch(/testo/);
  });

  it('stays bounded on 50k lines', () => {
    const lines = Array.from({ length: 50_000 }, (_, i) => `L${i};d;stoccaggio;;;;;`);
    const started = performance.now();
    const result = parseCsvPreview([HEADER, ...lines].join('\n'));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.troncato).toBe(true);
    expect(result.errori.some((e) => e.riga === null && /massimo/.test(e.messaggio))).toBe(true);
    expect(result.righe.length).toBeLessThanOrEqual(10);
  });

  it('flags a non-UTF-8 character even after the first 8 KB', () => {
    const filler = Array.from({ length: 400 }, (_, i) => `L${i};d;stoccaggio;;;;;`).join('\n');
    const result = parseCsvPreview(`${HEADER}\n${filler}\nCaff\uFFFD;d;stoccaggio;;;;;`);
    expect(result.errori.some((e) => /UTF-8/.test(e.messaggio))).toBe(true);
  });

  it('bounds one enormous line', () => {
    const result = parseCsvPreview(`${HEADER}\n${'x;'.repeat(MAX_CSV_BYTES / 2)}`);
    expect(result.errori).toHaveLength(1);
    expect(result.errori[0]?.riga).toBe(2);
  });
});
