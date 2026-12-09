import { describe, expect, it } from 'vitest';
import {
  adjustAuthorizedSchema,
  codeText,
  createLocationSchema,
  generateLocationsSchema,
  normalizeCode,
  releaseReservationSchema,
  reserveSchema,
  upsertMasterDataSchema,
} from '../src/index.js';

const reserve = (over: Record<string, unknown>) =>
  reserveSchema.safeParse({ id_articolo: 1, id_sede: 1, quantita: 1, ...over });
const adjust = (over: Record<string, unknown>) =>
  adjustAuthorizedSchema.safeParse({
    tipo: 'ADJUSTMENT_IN',
    id_articolo: 1,
    quantita: 1,
    id_ubicazione: 1,
    stato: 'disponibile',
    motivo: 'prova rettifica',
    ...over,
  });
const upsert = (tipo: string, dati: Record<string, unknown>) =>
  upsertMasterDataSchema.safeParse({ tipo, id: 1, dati });

describe('I-1 quantity bounds (attack-1) and A2-I1 tiny quantities', () => {
  it.each([1e308, 1e21, 9007199254740992, 1_000_000_001])('I-1 rejects %s', (quantita) => {
    expect(reserve({ quantita }).success).toBe(false);
  });
  it.each([0.0004, 0.0005, 1e-9, 1.2345, 0.5004])(
    'A2-I1 rejects %s (more than 3 decimals)',
    (q) => {
      expect(reserve({ quantita: q }).success).toBe(false);
    },
  );
  it.each([0.001, 1, 2.5, 123456789.123, 1_000_000_000])('accepts %s', (quantita) => {
    expect(reserve({ quantita }).success).toBe(true);
  });
  it('A2-I1 reports the Italian message on the field', () => {
    const r = reserve({ quantita: 0.0004 });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('decimali');
  });
});

describe('M-4 command schemas are strict', () => {
  it('rejects unknown keys on adjust-authorized', () => {
    expect(adjust({ foo: 1 }).success).toBe(false);
  });
  it('rejects unknown keys on reserve and release-reservation', () => {
    expect(reserve({ foo: 1 }).success).toBe(false);
    expect(releaseReservationSchema.safeParse({ id_riserva: 1, x: 1 }).success).toBe(false);
  });
});

describe('I-2 string length limits', () => {
  it('rejects a 1 MB motivo', () => {
    expect(adjust({ motivo: 'x'.repeat(1_000_000) }).success).toBe(false);
  });
  it('accepts a 1000 character motivo and rejects 1001', () => {
    expect(adjust({ motivo: 'x'.repeat(1000) }).success).toBe(true);
    expect(adjust({ motivo: 'x'.repeat(1001) }).success).toBe(false);
  });
  it('rejects oversize rif_tipo', () => {
    expect(reserve({ rif_tipo: 'x'.repeat(65), rif_id: 1 }).success).toBe(false);
  });
  it('rejects oversize location code, article code, ean and description', () => {
    const loc = {
      id_sede: 1,
      codice: 'A'.repeat(65),
      descrizione: 'd',
      tipo: 'stoccaggio',
    };
    expect(createLocationSchema.safeParse(loc).success).toBe(false);
    expect(upsert('articoli', { codice: 'A'.repeat(65), descrizione: 'd' }).success).toBe(false);
    expect(upsert('articoli', { codice: 'A', descrizione: 'd', ean: '1'.repeat(65) }).success).toBe(
      false,
    );
    expect(upsert('articoli', { codice: 'A', descrizione: 'x'.repeat(501) }).success).toBe(false);
  });
  it('rejects an oversize rack part in generate-locations', () => {
    const r = generateLocationsSchema.safeParse({
      id_sede: 1,
      tipo: 'stoccaggio',
      zona: 'A',
      corsie: ['C'.repeat(65)],
      scaffali: { da: 1, a: 1 },
      livelli: ['1'],
      posizioni: ['1'],
    });
    expect(r.success).toBe(false);
  });
});

describe('I-3 master data validation', () => {
  const order = (over: Record<string, unknown>) =>
    upsert('ordini-clienti', {
      codice: 'OC1',
      id_cliente: 1,
      id_sede_lavoro: 1,
      righe: [{ id: 1, descrizione: 'riga', quantita: 1 }],
      ...over,
    });
  it.each(['ieri', '99999-99-99', '2026-02-31', '2026-13-01', '2026-1-1', '2027-02-29'])(
    'I-3 rejects data_ordine %s',
    (data_ordine) => {
      expect(order({ data_ordine }).success).toBe(false);
    },
  );
  it.each(['2026-02-28', '2028-02-29', '2026-05-01T10:20:30Z', '2026-05-01T10:20:30.123+02:00'])(
    'I-3 accepts data_ordine %s',
    (data_ordine) => {
      expect(order({ data_ordine }).success).toBe(true);
    },
  );
  it('I-3 rejects an invalid data_promessa', () => {
    expect(order({ data_promessa: 'domani' }).success).toBe(false);
  });
  it('I-3 rejects an invalid arrivo_promesso', () => {
    const r = upsert('ordini-fornitori', {
      codice: 'OF1',
      id_fornitore: 1,
      id_sede_consegna: 1,
      arrivo_promesso: '2026-02-31',
      righe: [{ id: 1, id_articolo: 1, quantita: 1 }],
    });
    expect(r.success).toBe(false);
  });
  it('I-3 rejects an invalid email', () => {
    const cliente = (email: string) =>
      upsert('clienti', { tipo: 'azienda', ragione_sociale: 'ACME', email });
    expect(cliente('nonmail').success).toBe(false);
    expect(cliente('a@b').success).toBe(false);
    expect(cliente('mario.rossi@example.it').success).toBe(true);
    expect(upsert('fornitori', { ragione_sociale: 'F', email: 'bad mail@x.it' }).success).toBe(
      false,
    );
  });
  it('I-3 rejects iva outside 0-100 and negative or huge numbers', () => {
    const art = (over: Record<string, unknown>) =>
      upsert('articoli', { codice: 'A', descrizione: 'd', ...over });
    expect(art({ aliquota_iva: 100000 }).success).toBe(false);
    expect(art({ aliquota_iva: 100.5 }).success).toBe(false);
    expect(art({ aliquota_iva: 22 }).success).toBe(true);
    expect(art({ wms: { peso_kg: -3 } }).success).toBe(false);
    expect(art({ wms: { peso_kg: 1e308 } }).success).toBe(false);
    expect(art({ wms: { lunghezza_cm: -1 } }).success).toBe(false);
    expect(art({ costo: 1e308 }).success).toBe(false);
    expect(art({ costo: 12.5 }).success).toBe(true);
  });
  it('I-3 rejects a line quantity of 1e308 and duplicate line ids', () => {
    expect(order({ righe: [{ id: 1, descrizione: 'riga', quantita: 1e308 }] }).success).toBe(false);
    const dup = order({
      righe: [
        { id: 5, descrizione: 'a', quantita: 1 },
        { id: 5, descrizione: 'b', quantita: 1 },
      ],
    });
    expect(dup.success).toBe(false);
  });
  it('I-3 rejects reserve with rif_tipo but no rif_id (and the reverse)', () => {
    expect(reserve({ rif_tipo: 'ORDINE' }).success).toBe(false);
    expect(reserve({ rif_id: 3 }).success).toBe(false);
    expect(reserve({ rif_tipo: 'ORDINE', rif_id: 3 }).success).toBe(true);
  });
});

describe('I-4 text hygiene', () => {
  it('I-4 rejects NUL in free text', () => {
    expect(adjust({ motivo: 'ab\u0000cd' }).success).toBe(false);
  });
  it('I-4 rejects lone surrogates in free text', () => {
    expect(adjust({ motivo: 'ab\ud800cd' }).success).toBe(false);
  });
  it('I-4 accepts a well-formed surrogate pair', () => {
    expect(adjust({ motivo: 'prova \u{1F600} ok' }).success).toBe(true);
  });
  it('I-4 generate-locations rejects NUL and surrogates in every part', () => {
    const base = {
      id_sede: 1,
      tipo: 'stoccaggio',
      zona: 'A',
      corsie: ['C'],
      scaffali: { da: 1, a: 1 },
      livelli: ['1'],
      posizioni: ['1'],
    };
    expect(generateLocationsSchema.safeParse({ ...base, corsie: ['A\u0000'] }).success).toBe(false);
    expect(generateLocationsSchema.safeParse({ ...base, zona: 'a\ud800' }).success).toBe(false);
  });
  it('I-4 normalizeCode rejects NUL, lone surrogates and invisible format characters', () => {
    expect(() => normalizeCode('A\u0000')).toThrow();
    expect(() => normalizeCode('a\ud800')).toThrow();
    expect(() => normalizeCode('a​b')).toThrow();
    expect(() => normalizeCode('‮-1')).toThrow();
  });
});

describe('I-5 NFC normalization', () => {
  it('I-5 NFC and NFD codes normalize to the same value', () => {
    expect(normalizeCode('é-1')).toBe(normalizeCode('é-1'));
  });
  it('I-5 free text is stored NFC', () => {
    const r = adjust({ motivo: 'caffé corretto' });
    expect(r.success && r.data.motivo).toBe('caffé corretto');
  });
});

describe('codeText length after normalization', () => {
  it('measures the stored (normalized) code, not only the raw input', () => {
    expect(codeText(4).safeParse('ßßßß').success).toBe(true);
    expect(codeText(4).safeParse('ßßßßß').success).toBe(false);
    expect(codeText(4).safeParse('abcde').success).toBe(false);
  });
});
