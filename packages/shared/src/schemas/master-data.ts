import { z } from '../zod.js';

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

const id = z.number().int().positive();
const text = z.string().trim().min(1);
const optionalText = text.nullable().optional();
const flag = z.union([z.literal(0), z.literal(1)]);
const optionalFlag = flag.optional();
const optionalId = id.nullable().optional();
const money = z.number().finite().nonnegative();
const quantity = z.number().positive().finite();
const optionalNumber = z.number().finite().nullable().optional();

const sede = z.strictObject({
  nome: text,
  tipo: z.enum(['centrale', 'locale']),
  indirizzo: optionalText,
});

const articoloWms = z.strictObject({
  gestione: z.enum(['seriale', 'quantita']).optional(),
  richiede_controllo: optionalFlag,
  brand_interno: optionalFlag,
  unita_misura: text.optional(),
  peso_kg: optionalNumber,
  lunghezza_cm: optionalNumber,
  larghezza_cm: optionalNumber,
  altezza_cm: optionalNumber,
  id_ubicazione_pref: optionalId,
});

const articolo = z.strictObject({
  codice: text,
  descrizione: text,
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
  categoria: optionalText,
  costo: money.optional(),
  aliquota_iva: z.number().finite().nonnegative().optional(),
  id_fornitore_preferito: optionalId,
  ean: optionalText,
  serializzato: optionalFlag,
  attivo: optionalFlag,
  wms: articoloWms.optional(),
});

const fornitore = z.strictObject({
  ragione_sociale: text,
  partita_iva: optionalText,
  telefono: optionalText,
  email: optionalText,
  referente: optionalText,
  attivo: optionalFlag,
});

const cliente = z.strictObject({
  tipo: z.enum(['privato', 'azienda']),
  nome: optionalText,
  cognome: optionalText,
  ragione_sociale: text,
  telefono: optionalText,
  email: optionalText,
  indirizzo: optionalText,
  cap: z.string().length(5).nullable().optional(),
  citta: optionalText,
  provincia: z.string().length(2).nullable().optional(),
  partita_iva: optionalText,
  codice_fiscale: optionalText,
  stato: z.enum(['da_validare', 'da_completare', 'attivo', 'disattivato']).optional(),
});

const corriere = z.strictObject({
  codice: text,
  nome: text,
  url_tracking: optionalText,
  attivo: optionalFlag,
});

const rigaOrdineCliente = z.strictObject({
  id,
  id_articolo: optionalId,
  tipo_riga: text.optional(),
  descrizione: text,
  quantita: quantity,
});

const ordineCliente = z.strictObject({
  codice: text,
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
  data_ordine: text.optional(),
  data_promessa: optionalText,
  righe: z.array(rigaOrdineCliente),
});

const rigaOrdineFornitore = z.strictObject({
  id,
  id_articolo: id,
  quantita: quantity,
  prezzo_acquisto: optionalNumber,
});

const ordineFornitore = z.strictObject({
  codice: text,
  id_fornitore: id,
  id_ordine: optionalId,
  id_sede_consegna: id,
  id_utente: optionalId,
  stato: z
    .enum(['bozza', 'inviato', 'confermato', 'ricezione_parziale', 'ricevuto', 'annullato'])
    .optional(),
  arrivo_promesso: optionalText,
  righe: z.array(rigaOrdineFornitore),
});

function variant<T extends MasterDataType, S extends z.ZodType>(tipo: T, dati: S) {
  return z.object({ tipo: z.literal(tipo), id, dati });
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
