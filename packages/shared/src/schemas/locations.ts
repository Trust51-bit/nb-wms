import { z } from '../zod.js';
import { boundedText, codeText, MAX_DESCRIPTION_LENGTH, positiveId } from './primitives.js';

// Input schemas of the location commands (M1): single create/update, rack generator, CSV import.

export const LOCATION_TYPES = [
  'ricevimento',
  'controllo',
  'stoccaggio',
  'prelievo',
  'quarantena',
  'cross_docking',
  'spedizione',
  'transito',
  'rientri',
] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

/** Maximum number of locations created by one generator call or one CSV import. */
export const MAX_LOCATIONS_PER_CALL = 2000;
/** The shelf number is rendered with 2 digits in the generated code. */
export const MAX_SHELF_NUMBER = 99;
const MAX_CSV_LENGTH = 2_000_000;

/** A generated location code is the 5 parts joined by `-`: it must fit the code limit. */
export const MAX_LOCATION_CODE_LENGTH = 64;

const id = positiveId;
const text = boundedText(MAX_DESCRIPTION_LENGTH);
const optionalText = text.optional();
const locationType = z.enum(LOCATION_TYPES);
const codePart = codeText(MAX_LOCATION_CODE_LENGTH);

export const createLocationSchema = z.strictObject({
  id_sede: id,
  codice: codeText(MAX_LOCATION_CODE_LENGTH),
  descrizione: text,
  tipo: locationType,
  zona: optionalText,
  corsia: optionalText,
  scaffale: optionalText,
  livello: optionalText,
  posizione: optionalText,
});
export type CreateLocationInput = z.infer<typeof createLocationSchema>;

export const updateLocationSchema = z.strictObject({
  id_ubicazione: id,
  descrizione: text.optional(),
  tipo: locationType.optional(),
  attiva: z.boolean().optional(),
  bloccata: z.boolean().optional(),
});
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;

export const generateLocationsSchema = z
  .strictObject({
    id_sede: id,
    tipo: locationType,
    zona: codePart,
    corsie: z.array(codePart).min(1),
    scaffali: z.strictObject({
      da: z.number().int().min(1).max(MAX_SHELF_NUMBER),
      a: z.number().int().min(1).max(MAX_SHELF_NUMBER),
    }),
    livelli: z.array(codePart).min(1),
    posizioni: z.array(codePart).min(1),
  })
  .refine((v) => v.scaffali.da <= v.scaffali.a, {
    path: ['scaffali'],
    message: 'Intervallo scaffali non valido: "da" non può superare "a"',
  });
export type GenerateLocationsInput = z.infer<typeof generateLocationsSchema>;

export const importLocationsCsvSchema = z.strictObject({
  id_sede: id,
  csv: z.string().min(1).max(MAX_CSV_LENGTH),
});
export type ImportLocationsCsvInput = z.infer<typeof importLocationsCsvSchema>;
