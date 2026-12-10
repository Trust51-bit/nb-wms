import { z } from '../zod.js';
import {
  boundedText,
  codeText,
  email,
  isoDate,
  MAX_CODE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_VAT_RATE,
  nonNegativeMeasure,
  positiveId,
  quantity,
} from './primitives.js';

// Input schema of UpsertMasterData (M1, S22): master data owned by the CRM, sent to the WMS
// with the CRM's own ids. `dati` fields are the real column names (snake_case) of the table,
// limited to the columns the CRM owns. Optional fields are left untouched on update.

export const MASTER_DATA_TYPES = [
  'sedi',
  'articoli',
  'fornitori',
  'clienti',
  'corrieri',
  'ordini-clienti',
  'ordini-fornitori',
] as const;
export type MasterDataType = (typeof MASTER_DATA_TYPES)[number];

const id = positiveId;
const name = boundedText(MAX_NAME_LENGTH);
const description = boundedText(MAX_DESCRIPTION_LENGTH);
const code = codeText(MAX_CODE_LENGTH);
const optionalName = name.nullable().optional();
const optionalDescription = description.nullable().optional();
const optionalCode = code.nullable().optional();
const flag = z.union([z.literal(0), z.literal(1)]);
const optionalFlag = flag.optional();
const optionalId = id.nullable().optional();
const money = nonNegativeMeasure;
const optionalNumber = nonNegativeMeasure.nullable().optional();
const optionalDate = isoDate.nullable().optional();
const optionalEmail = email.nullable().optional();

/** Upper bound of lines in one order body. */
export const MAX_LINES = 1000;

/** Two lines with the same CRM id in one body would silently collapse into one. */
function uniqueLineIds(lines: readonly { id: number }[], ctx: z.RefinementCtx): void {
  const seen = new Set<number>();
  lines.forEach((line, index) => {
    if (!seen.has(line.id)) {
      seen.add(line.id);
      return;
    }
    ctx.addIssue({
      code: 'custom',
      path: [index, 'id'],
      message: `Id riga duplicato: ${line.id}`,
    });
  });
}

const sede = z.strictObject({
  nome: name,
  tipo: z.enum(['centrale', 'locale']),
  indirizzo: optionalDescription,
});

const articoloWms = z.strictObject({
  gestione: z.enum(['seriale', 'quantita']).optional(),
  richiede_controllo: optionalFlag,
  brand_interno: optionalFlag,
  unita_misura: boundedText(MAX_CODE_LENGTH).optional(),
  peso_kg: optionalNumber,
  lunghezza_cm: optionalNumber,
  larghezza_cm: optionalNumber,
  altezza_cm: optionalNumber,
  id_ubicazione_pref: optionalId,
});

const articolo = z.strictObject({
  codice: code,
  descrizione: description,
  tipo: z
    .enum([
      'finito',
      'componente',
      'semilavorato',
      'configurabile',
      'servizio',
      'canone',
      'noleggio',
    ])
    .optional(),
  categoria: optionalName,
  costo: money.optional(),
  aliquota_iva: z.number().finite().min(0).max(MAX_VAT_RATE).optional(),
  id_fornitore_preferito: optionalId,
  ean: optionalCode,
  serializzato: optionalFlag,
  attivo: optionalFlag,
  wms: articoloWms.optional(),
});

const fornitore = z.strictObject({
  ragione_sociale: name,
  partita_iva: optionalCode,
  telefono: optionalCode,
  email: optionalEmail,
  referente: optionalName,
  attivo: optionalFlag,
});

const cliente = z.strictObject({
  tipo: z.enum(['privato', 'azienda']),
  nome: optionalName,
  cognome: optionalName,
  ragione_sociale: name,
  telefono: optionalCode,
  email: optionalEmail,
  indirizzo: optionalDescription,
  cap: boundedText(5).length(5).nullable().optional(),
  citta: optionalName,
  provincia: boundedText(2).length(2).nullable().optional(),
  partita_iva: optionalCode,
  codice_fiscale: optionalCode,
  stato: z.enum(['da_validare', 'da_completare', 'attivo', 'disattivato']).optional(),
});

const corriere = z.strictObject({
  codice: code,
  nome: name,
  url_tracking: optionalDescription,
  attivo: optionalFlag,
});

const rigaOrdineCliente = z.strictObject({
  id,
  id_articolo: optionalId,
  tipo_riga: boundedText(MAX_CODE_LENGTH).optional(),
  descrizione: description,
  quantita: quantity,
});

const ordineCliente = z.strictObject({
  codice: code,
  id_preventivo: optionalId,
  id_cliente: id,
  id_sede_lavoro: id,
  stato: z
    .enum([
      'confermato',
      'in_approvvigionamento',
      'in_assemblaggio',
      'pronto',
      'spedito',
      'consegnato',
      'annullato',
    ])
    .optional(),
  data_ordine: isoDate.optional(),
  data_promessa: optionalDate,
  righe: z.array(rigaOrdineCliente).max(MAX_LINES).superRefine(uniqueLineIds),
});

const rigaOrdineFornitore = z.strictObject({
  id,
  id_articolo: id,
  quantita: quantity,
  prezzo_acquisto: optionalNumber,
});

const ordineFornitore = z.strictObject({
  codice: code,
  id_fornitore: id,
  id_ordine: optionalId,
  id_sede_consegna: id,
  id_utente: optionalId,
  stato: z
    .enum(['bozza', 'inviato', 'confermato', 'ricezione_parziale', 'ricevuto', 'annullato'])
    .optional(),
  arrivo_promesso: optionalDate,
  righe: z.array(rigaOrdineFornitore).max(MAX_LINES).superRefine(uniqueLineIds),
});

function variant<T extends MasterDataType, S extends z.ZodType>(tipo: T, dati: S) {
  return z.strictObject({ tipo: z.literal(tipo), id, dati });
}

export const upsertMasterDataSchema = z.discriminatedUnion('tipo', [
  variant('sedi', sede),
  variant('articoli', articolo),
  variant('fornitori', fornitore),
  variant('clienti', cliente),
  variant('corrieri', corriere),
  variant('ordini-clienti', ordineCliente),
  variant('ordini-fornitori', ordineFornitore),
]);
export type UpsertMasterDataInput = z.infer<typeof upsertMasterDataSchema>;

export type MasterDataOf<T extends MasterDataType> = Extract<
  UpsertMasterDataInput,
  { tipo: T }
>['dati'];
