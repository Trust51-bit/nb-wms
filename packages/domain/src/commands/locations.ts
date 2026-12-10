import type { DB } from '@nbwms/db';
import {
  createLocationSchema,
  DomainError,
  type GenerateLocationsInput,
  generateLocationsSchema,
  importLocationsCsvSchema,
  MAX_LOCATION_CODE_LENGTH,
  MAX_LOCATIONS_PER_CALL,
  normalizeCode,
  QTY_TOLERANCE,
  updateLocationSchema,
} from '@nbwms/shared';
import type { Insertable, Transaction } from 'kysely';
import { defineCommand } from '../engine.js';
import { csvFieldKey, parseLocationsCsv } from './locations-csv.js';

// Location master data (M1 design §Obiettivi 2). The code is immutable once created.

const CHUNK_SIZE = 200;
const SHELF_DIGITS = 2;

export type GenerateLocationsResult = { creati: number; saltati: string[] };
export type ImportLocationsResult = { creati: number };

type NewLocation = Insertable<DB['UBICAZIONE']>;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK_SIZE) out.push(items.slice(i, i + CHUNK_SIZE));
  return out;
}

function toCode(raw: string, field: string): string {
  try {
    return normalizeCode(raw);
  } catch {
    throw new DomainError('ERRORE_VALIDAZIONE', 'Codice non valido.', {
      fields: { [field]: 'Codice non valido' },
    });
  }
}

async function assertSiteExists(trx: Transaction<DB>, idSede: number): Promise<void> {
  const site = await trx
    .selectFrom('SEDE')
    .select('id_sede')
    .where('id_sede', '=', idSede)
    .executeTakeFirst();
  if (site === undefined) {
    throw new DomainError('NON_TROVATO', 'Sede non trovata.', { details: { id_sede: idSede } });
  }
}

async function existingCodes(
  trx: Transaction<DB>,
  idSede: number,
  codes: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks(codes)) {
    const rows = await trx
      .selectFrom('UBICAZIONE')
      .select('codice')
      .where('id_sede', '=', idSede)
      .where('codice', 'in', part)
      .execute();
    for (const row of rows) found.add(row.codice);
  }
  return found;
}

async function insertAll(trx: Transaction<DB>, rows: readonly NewLocation[]): Promise<void> {
  for (const part of chunks(rows)) {
    await trx.insertInto('UBICAZIONE').values(part).execute();
  }
}

/** Every generated code is `zona-corsia-NN-livello-posizione`: the longest one must fit. */
function checkCodeLengths(
  zona: string,
  corsie: readonly string[],
  livelli: readonly string[],
  posizioni: readonly string[],
): void {
  const widest = (parts: readonly string[]) => Math.max(...parts.map((p) => p.length));
  const length =
    zona.length + widest(corsie) + SHELF_DIGITS + widest(livelli) + widest(posizioni) + 4;
  if (length <= MAX_LOCATION_CODE_LENGTH) return;
  throw new DomainError(
    'ERRORE_VALIDAZIONE',
    `Codice ubicazione troppo lungo: massimo ${MAX_LOCATION_CODE_LENGTH} caratteri.`,
    { fields: { input: `Il codice generato supera ${MAX_LOCATION_CODE_LENGTH} caratteri` } },
  );
}

const flag = (value: boolean) => (value ? 1 : 0);

export const CreateLocation = defineCommand({
  name: 'CreateLocation',
  schema: createLocationSchema,
  run: async (trx, input) => {
    await assertSiteExists(trx, input.id_sede);
    const codice = toCode(input.codice, 'codice');
    if ((await existingCodes(trx, input.id_sede, [codice])).size > 0) {
      throw new DomainError(
        'ERRORE_VALIDAZIONE',
        `L'ubicazione ${codice} esiste già in questa sede.`,
        {
          fields: { codice: `Il codice ${codice} esiste già in questa sede` },
        },
      );
    }
    const dopo = await trx
      .insertInto('UBICAZIONE')
      .values({
        id_sede: input.id_sede,
        codice,
        descrizione: input.descrizione,
        tipo: input.tipo,
        zona: input.zona ?? null,
        corsia: input.corsia ?? null,
        scaffale: input.scaffale ?? null,
        livello: input.livello ?? null,
        posizione: input.posizione ?? null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return {
      result: { id_ubicazione: dopo.id_ubicazione, codice },
      audit: { entita: 'UBICAZIONE', idEntita: dopo.id_ubicazione, dopo },
    };
  },
});

const TRANSIT = 'transito';

/**
 * C-29: V_DISPONIBILITA excludes 'transito' locations and inactive ones are unusable, so changing
 * either while stock sits there would silently change availability without an outbox event.
 * Such changes are only allowed on an empty location (no balance and no product unit).
 */
async function assertAvailabilityStaysConsistent(
  trx: Transaction<DB>,
  before: { id_ubicazione: number; tipo: string; attiva: number },
  input: { tipo?: string | undefined; attiva?: boolean | undefined },
): Promise<void> {
  const changesTransit =
    input.tipo !== undefined &&
    input.tipo !== before.tipo &&
    (input.tipo === TRANSIT || before.tipo === TRANSIT);
  const deactivates = input.attiva === false && before.attiva === 1;
  if (!changesTransit && !deactivates) return;
  const holdsStock = await locationHoldsStock(trx, before.id_ubicazione);
  if (!holdsStock) return;
  const message =
    'L\u2019ubicazione contiene ancora giacenza: svuotarla prima di cambiarne il tipo da/verso transito o di disattivarla.';
  throw new DomainError('ERRORE_VALIDAZIONE', message, {
    fields: changesTransit ? { tipo: message } : { attiva: message },
    details: { id_ubicazione: before.id_ubicazione },
  });
}

async function locationHoldsStock(trx: Transaction<DB>, idUbicazione: number): Promise<boolean> {
  const balance = await trx
    .selectFrom('SALDO_STOCK')
    .select('id_articolo')
    .where('id_ubicazione', '=', idUbicazione)
    .where('quantita', '>', QTY_TOLERANCE)
    .executeTakeFirst();
  if (balance !== undefined) return true;
  const unit = await trx
    .selectFrom('UNITA_PRODOTTO')
    .select('id_unita_prodotto')
    .where('id_ubicazione', '=', idUbicazione)
    .executeTakeFirst();
  return unit !== undefined;
}

export const UpdateLocation = defineCommand({
  name: 'UpdateLocation',
  schema: updateLocationSchema,
  run: async (trx, input) => {
    const prima = await trx
      .selectFrom('UBICAZIONE')
      .selectAll()
      .where('id_ubicazione', '=', input.id_ubicazione)
      .executeTakeFirst();
    if (prima === undefined) {
      throw new DomainError('NON_TROVATO', 'Ubicazione non trovata.', {
        details: { id_ubicazione: input.id_ubicazione },
      });
    }
    await assertAvailabilityStaysConsistent(trx, prima, input);
    const changes = {
      ...(input.descrizione === undefined ? {} : { descrizione: input.descrizione }),
      ...(input.tipo === undefined ? {} : { tipo: input.tipo }),
      ...(input.attiva === undefined ? {} : { attiva: flag(input.attiva) }),
      ...(input.bloccata === undefined ? {} : { bloccata: flag(input.bloccata) }),
    };
    if (Object.keys(changes).length === 0) {
      return {
        result: { id_ubicazione: prima.id_ubicazione },
        audit: { entita: 'UBICAZIONE', idEntita: prima.id_ubicazione },
      };
    }
    const dopo = await trx
      .updateTable('UBICAZIONE')
      .set(changes)
      .where('id_ubicazione', '=', input.id_ubicazione)
      .returningAll()
      .executeTakeFirstOrThrow();
    const keys = Object.keys(changes) as (keyof typeof changes)[];
    const only = (row: Record<string, unknown>) =>
      Object.fromEntries(keys.map((key) => [key, row[key]]));
    return {
      result: { id_ubicazione: dopo.id_ubicazione },
      audit: {
        entita: 'UBICAZIONE',
        idEntita: dopo.id_ubicazione,
        prima: only(prima),
        dopo: only(dopo),
      },
    };
  },
});

function shelfRange(da: number, a: number): string[] {
  return Array.from({ length: a - da + 1 }, (_, i) => String(da + i).padStart(SHELF_DIGITS, '0'));
}

const unique = (values: readonly string[], field: string) => [
  ...new Set(values.map((v) => toCode(v, field))),
];

type GenerationParts = {
  zona: string;
  corsie: string[];
  scaffali: string[];
  livelli: string[];
  posizioni: string[];
};

type GeneratedLocation = {
  codice: string;
  zona: string;
  corsia: string;
  scaffale: string;
  livello: string;
  posizione: string;
};

function generationParts(input: GenerateLocationsInput): GenerationParts {
  return {
    zona: toCode(input.zona, 'zona'),
    corsie: unique(input.corsie, 'corsie'),
    scaffali: shelfRange(input.scaffali.da, input.scaffali.a),
    livelli: unique(input.livelli, 'livelli'),
    posizioni: unique(input.posizioni, 'posizioni'),
  };
}

function expand(parts: GenerationParts): GeneratedLocation[] {
  const out: GeneratedLocation[] = [];
  for (const corsia of parts.corsie) {
    for (const scaffale of parts.scaffali) {
      for (const livello of parts.livelli) {
        for (const posizione of parts.posizioni) {
          const { zona } = parts;
          const codice = [zona, corsia, scaffale, livello, posizione].join('-');
          out.push({ codice, zona, corsia, scaffale, livello, posizione });
        }
      }
    }
  }
  return out;
}

/** The codes `GenerateLocations` would create, in order (the interface previews against this). */
export function generatedLocationCodes(input: GenerateLocationsInput): string[] {
  return expand(generationParts(input)).map((l) => l.codice);
}

export const GenerateLocations = defineCommand({
  name: 'GenerateLocations',
  schema: generateLocationsSchema,
  run: async (trx, input) => {
    await assertSiteExists(trx, input.id_sede);
    const parts = generationParts(input);
    const { zona, corsie, scaffali, livelli, posizioni } = parts;
    const total = corsie.length * scaffali.length * livelli.length * posizioni.length;
    if (total > MAX_LOCATIONS_PER_CALL) {
      throw new DomainError(
        'IMPORT_NON_VALIDO',
        `Troppe ubicazioni: ${total} richieste, massimo ${MAX_LOCATIONS_PER_CALL} per generazione.`,
        { details: { richieste: total, massimo: MAX_LOCATIONS_PER_CALL } },
      );
    }
    checkCodeLengths(zona, corsie, livelli, posizioni);
    const candidates: NewLocation[] = expand(parts).map((l) => ({
      id_sede: input.id_sede,
      ...l,
      descrizione: l.codice,
      tipo: input.tipo,
    }));
    const existing = await existingCodes(
      trx,
      input.id_sede,
      candidates.map((c) => c.codice),
    );
    const toCreate = candidates.filter((c) => !existing.has(c.codice));
    await insertAll(trx, toCreate);
    const saltati = candidates.filter((c) => existing.has(c.codice)).map((c) => c.codice);
    const result: GenerateLocationsResult = { creati: toCreate.length, saltati };
    return {
      result,
      audit: {
        entita: 'UBICAZIONE',
        dopo: { id_sede: input.id_sede, creati: toCreate.length, saltati: saltati.length },
      },
    };
  },
});

export const ImportLocationsCsv = defineCommand({
  name: 'ImportLocationsCsv',
  schema: importLocationsCsvSchema,
  run: async (trx, input) => {
    await assertSiteExists(trx, input.id_sede);
    const parsed = parseLocationsCsv(input.csv);
    if (!parsed.ok) throw importError(parsed.fields);
    const existing = await existingCodes(
      trx,
      input.id_sede,
      parsed.rows.map((r) => r.location.codice),
    );
    const fields = Object.fromEntries(
      parsed.rows
        .filter((r) => existing.has(r.location.codice))
        .map((r) => [
          csvFieldKey(r.line),
          `Il codice ${r.location.codice} esiste già in questa sede`,
        ]),
    );
    if (Object.keys(fields).length > 0) throw importError(fields);
    await insertAll(
      trx,
      parsed.rows.map((r) => ({ id_sede: input.id_sede, ...r.location })),
    );
    const result: ImportLocationsResult = { creati: parsed.rows.length };
    return {
      result,
      audit: { entita: 'UBICAZIONE', dopo: { id_sede: input.id_sede, creati: result.creati } },
    };
  },
});

function importError(fields: Record<string, string>): DomainError {
  const first = Object.entries(fields)[0];
  const summary = first === undefined ? '' : ` ${first[0].replace('_', ' ')}: ${first[1]}.`;
  return new DomainError(
    'IMPORT_NON_VALIDO',
    `Importazione rifiutata, nessuna ubicazione creata.${summary}`,
    {
      fields,
    },
  );
}
