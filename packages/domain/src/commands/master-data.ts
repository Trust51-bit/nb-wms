import {
  DomainError,
  type MasterDataOf,
  type MasterDataType,
  upsertMasterDataSchema,
} from '@nbwms/shared';
import { defineCommand } from '../engine.js';
import {
  checkReservedLines,
  type LineInput,
  type LineSpec,
  linesOf,
  replaceLines,
} from './master-data/lines.js';
import {
  checkRefs,
  findRow,
  type LooseDb,
  mapConstraintError,
  normalizeCodes,
  type Ref,
  type Row,
  splitDati,
  type Upserted,
  upsertRow,
} from './master-data/persist.js';

// Master data owned by the CRM (design §Obiettivi 4, §Precisazioni 5): records arrive with
// the CRM's own id, are inserted or updated, and are never deleted ("disattivazione" is the
// record's own attivo/stato column). Missing foreign keys fail with RIFERIMENTO_MANCANTE.
// No stock changes, hence no outbox event.

export type UpsertMasterDataResult = { creato: boolean };

type Spec = { table: string; idColumn: string; codes: readonly string[] };

const SPECS: Record<MasterDataType, Spec> = {
  sedi: { table: 'SEDE', idColumn: 'id_sede', codes: [] },
  articoli: { table: 'ARTICOLO', idColumn: 'id_articolo', codes: ['codice', 'ean'] },
  fornitori: { table: 'FORNITORE', idColumn: 'id_fornitore', codes: ['partita_iva'] },
  clienti: {
    table: 'CLIENTE',
    idColumn: 'id_cliente',
    codes: ['partita_iva', 'codice_fiscale'],
  },
  corrieri: { table: 'CORRIERE', idColumn: 'id_corriere', codes: ['codice'] },
  'ordini-clienti': { table: 'ORDINE_CLIENTE', idColumn: 'id_ordine', codes: ['codice'] },
  'ordini-fornitori': {
    table: 'ORDINE_FORNITORE',
    idColumn: 'id_ordine_fornitore',
    codes: ['codice'],
  },
};

const CUSTOMER_LINES: LineSpec = {
  table: 'RIGA_ORDINE',
  idColumn: 'id_riga_ordine',
  parentColumn: 'id_ordine',
};
const SUPPLIER_LINES: LineSpec = {
  table: 'RIGA_ORDINE_FORNITORE',
  idColumn: 'id_riga_of',
  parentColumn: 'id_ordine_fornitore',
};

const WMS_TABLE = 'ARTICOLO_WMS';
const WMS_ID = 'id_articolo';

const ref = (
  field: string,
  table: string,
  idColumn: string,
  id: number | null | undefined,
  message: string,
): Ref => ({ field, table, idColumn, id, message });

export const UpsertMasterData = defineCommand({
  name: 'UpsertMasterData',
  schema: upsertMasterDataSchema,
  run: async (trx, input) => {
    const db = trx as unknown as LooseDb;
    const spec = SPECS[input.tipo];
    try {
      const saved = await save(db, input);
      return {
        result: { creato: saved.upserted.creato } satisfies UpsertMasterDataResult,
        audit: {
          entita: spec.table,
          idEntita: input.id,
          prima:
            saved.upserted.prima === null ? null : { ...saved.upserted.prima, ...saved.before },
          dopo: { ...saved.upserted.dopo, ...saved.after },
        },
      };
    } catch (error) {
      throw mapConstraintError(error);
    }
  },
});

type Saved = { upserted: Upserted; before: Row; after: Row };
type Input = { tipo: MasterDataType; id: number; dati: unknown };

function save(db: LooseDb, input: Input): Promise<Saved> {
  switch (input.tipo) {
    case 'articoli':
      return saveArticle(db, input.id, input.dati as MasterDataOf<'articoli'>);
    case 'ordini-clienti':
      return saveCustomerOrder(db, input.id, input.dati as MasterDataOf<'ordini-clienti'>);
    case 'ordini-fornitori':
      return saveSupplierOrder(db, input.id, input.dati as MasterDataOf<'ordini-fornitori'>);
    default:
      return saveSimple(db, input, []);
  }
}

async function saveSimple(db: LooseDb, input: Input, refs: readonly Ref[]): Promise<Saved> {
  const spec = SPECS[input.tipo];
  await checkRefs(db, refs);
  const values = normalizeCodes(input.dati as Row, spec.codes);
  const upserted = await upsertRow(db, spec.table, spec.idColumn, input.id, values);
  return { upserted, before: {}, after: {} };
}

async function saveArticle(
  db: LooseDb,
  id: number,
  dati: MasterDataOf<'articoli'>,
): Promise<Saved> {
  const spec = SPECS.articoli;
  const { own, rest } = splitDati(dati, ['wms']);
  await checkRefs(db, [
    ref(
      'id_fornitore_preferito',
      'FORNITORE',
      'id_fornitore',
      dati.id_fornitore_preferito,
      'Fornitore non ancora inviato al WMS',
    ),
    ref(
      'wms.id_ubicazione_pref',
      'UBICAZIONE',
      'id_ubicazione',
      dati.wms?.id_ubicazione_pref,
      'Ubicazione non trovata',
    ),
  ]);
  const gestione = await resolveManagement(db, id, dati);
  const upserted = await upsertRow(
    db,
    spec.table,
    spec.idColumn,
    id,
    normalizeCodes(own, spec.codes),
  );
  const wms = await upsertRow(db, WMS_TABLE, WMS_ID, id, {
    ...rest.wms,
    ...(gestione === undefined ? {} : { gestione }),
  });
  return { upserted, before: { wms: wms.prima }, after: { wms: wms.dopo } };
}

type Management = 'seriale' | 'quantita';

/**
 * The ledger decides serial tracking from ARTICOLO_WMS.gestione only, so it is kept
 * consistent with `serializzato` and frozen while the article has stock or units.
 */
async function resolveManagement(
  db: LooseDb,
  id: number,
  dati: MasterDataOf<'articoli'>,
): Promise<Management | undefined> {
  const fromFlag: Management | undefined =
    dati.serializzato === undefined ? undefined : dati.serializzato === 1 ? 'seriale' : 'quantita';
  const given = dati.wms?.gestione;
  if (given !== undefined && fromFlag !== undefined && given !== fromFlag) {
    throw managementError('La gestione indicata non è coerente con il flag serializzato.');
  }
  const wanted = given ?? fromFlag;
  if (wanted === undefined) return undefined;
  const current = await findRow(db, WMS_TABLE, WMS_ID, id);
  const currentManagement = (current?.gestione as Management | undefined) ?? 'quantita';
  if (wanted !== currentManagement && (await hasStockOrUnits(db, id))) {
    throw managementError(
      "Il tipo di gestione (seriale o a quantità) non può cambiare finché l'articolo ha giacenza o esemplari.",
    );
  }
  return wanted;
}

function managementError(message: string): DomainError {
  return new DomainError('ERRORE_VALIDAZIONE', message, { fields: { 'wms.gestione': message } });
}

async function hasStockOrUnits(db: LooseDb, id: number): Promise<boolean> {
  const stock = await db
    .selectFrom('SALDO_STOCK')
    .select('quantita')
    .where('id_articolo', '=', id)
    .where('quantita', '>', 0)
    .executeTakeFirst();
  if (stock !== undefined) return true;
  const unit = await db
    .selectFrom('UNITA_PRODOTTO')
    .select('id_unita_prodotto')
    .where('id_articolo', '=', id)
    .executeTakeFirst();
  return unit !== undefined;
}

async function saveCustomerOrder(
  db: LooseDb,
  id: number,
  dati: MasterDataOf<'ordini-clienti'>,
): Promise<Saved> {
  const spec = SPECS['ordini-clienti'];
  const { own, rest } = splitDati(dati, ['righe']);
  const righe = rest.righe as LineInput[];
  await checkRefs(db, [
    ref(
      'id_cliente',
      'CLIENTE',
      'id_cliente',
      dati.id_cliente,
      'Cliente non ancora inviato al WMS',
    ),
    ref('id_sede_lavoro', 'SEDE', 'id_sede', dati.id_sede_lavoro, 'Sede non trovata'),
    ...righe.map((riga, index) =>
      ref(
        `righe.${index}.id_articolo`,
        'ARTICOLO',
        'id_articolo',
        riga.id_articolo,
        'Articolo non ancora inviato al WMS',
      ),
    ),
  ]);
  const before = await linesOf(db, CUSTOMER_LINES, id);
  await checkReservedLines(db, CUSTOMER_LINES, id, righe);
  const upserted = await upsertRow(
    db,
    spec.table,
    spec.idColumn,
    id,
    normalizeCodes(own, spec.codes),
  );
  const after = await replaceLines(db, CUSTOMER_LINES, id, righe);
  return { upserted, before: { righe: before }, after: { righe: after } };
}

async function saveSupplierOrder(
  db: LooseDb,
  id: number,
  dati: MasterDataOf<'ordini-fornitori'>,
): Promise<Saved> {
  const spec = SPECS['ordini-fornitori'];
  const { own, rest } = splitDati(dati, ['righe']);
  const righe = rest.righe as LineInput[];
  await checkRefs(db, [
    ref(
      'id_fornitore',
      'FORNITORE',
      'id_fornitore',
      dati.id_fornitore,
      'Fornitore non ancora inviato al WMS',
    ),
    ref(
      'id_ordine',
      'ORDINE_CLIENTE',
      'id_ordine',
      dati.id_ordine,
      'Ordine cliente non ancora inviato al WMS',
    ),
    ref('id_sede_consegna', 'SEDE', 'id_sede', dati.id_sede_consegna, 'Sede non trovata'),
    ref('id_utente', 'UTENTE', 'id_utente', dati.id_utente, 'Utente non trovato'),
    ...righe.map((riga, index) =>
      ref(
        `righe.${index}.id_articolo`,
        'ARTICOLO',
        'id_articolo',
        riga.id_articolo,
        'Articolo non ancora inviato al WMS',
      ),
    ),
  ]);
  const before = await linesOf(db, SUPPLIER_LINES, id);
  const upserted = await upsertRow(
    db,
    spec.table,
    spec.idColumn,
    id,
    normalizeCodes(own, spec.codes),
  );
  const after = await replaceLines(db, SUPPLIER_LINES, id, righe);
  return { upserted, before: { righe: before }, after: { righe: after } };
}
