import { z } from '../zod.js';

// Input schemas of the stock and reservation commands (M1). Field names are snake_case,
// as in the REST API; the same schemas generate the OpenAPI document.

export const STOCK_STATES = ['controllo', 'disponibile', 'bloccato'] as const;
export type StockState = (typeof STOCK_STATES)[number];

/** Minimum length of the free-text reasons (block note, adjustment and reversal motivo). */
export const MIN_REASON_LENGTH = 3;

const id = z.number().int().positive();
const quantity = z.number().positive().finite();
const stockState = z.enum(STOCK_STATES);
const reason = z.string().trim().min(MIN_REASON_LENGTH);
const code = z.string().trim().min(1);

export const moveStockSchema = z.object({
  id_articolo: id,
  id_unita_prodotto: id.optional(),
  quantita: quantity,
  id_ubicazione_da: id,
  id_ubicazione_a: id,
  stato: stockState,
});
export type MoveStockInput = z.infer<typeof moveStockSchema>;

export const blockStockSchema = z.object({
  id_articolo: id,
  id_unita_prodotto: id.optional(),
  quantita: quantity,
  id_ubicazione: id,
  stato_da: z.enum(['controllo', 'disponibile']),
  motivo_blocco: code,
  nota: reason,
});
export type BlockStockInput = z.infer<typeof blockStockSchema>;

export const releaseStockSchema = z.object({
  id_articolo: id,
  id_unita_prodotto: id.optional(),
  quantita: quantity,
  id_ubicazione: id,
  stato_da: z.enum(['controllo', 'bloccato']),
});
export type ReleaseStockInput = z.infer<typeof releaseStockSchema>;

/** An adjustment needs a block reason exactly when it brings stock in as `bloccato`. */
const entersBlocked = (v: { tipo: string; stato: StockState }) =>
  v.tipo === 'ADJUSTMENT_IN' && v.stato === 'bloccato';

export const adjustAuthorizedSchema = z
  .object({
    tipo: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']),
    id_articolo: id,
    id_unita_prodotto: id.optional(),
    quantita: quantity,
    id_ubicazione: id,
    stato: stockState,
    motivo: reason,
    motivo_blocco: code.optional(),
  })
  .refine((v) => !entersBlocked(v) || v.motivo_blocco !== undefined, {
    path: ['motivo_blocco'],
    message: 'Motivo di blocco obbligatorio per una rettifica in entrata come bloccato',
  })
  .refine((v) => entersBlocked(v) || v.motivo_blocco === undefined, {
    path: ['motivo_blocco'],
    message: 'Il motivo di blocco vale solo per una rettifica in entrata come bloccato',
  });
export type AdjustAuthorizedInput = z.infer<typeof adjustAuthorizedSchema>;

export const reverseMovementSchema = z.object({
  id_movimento: id,
  motivo: reason,
  /** Required when the reversal brings stock back to `bloccato` (e.g. undoing a release). */
  motivo_blocco: code.optional(),
});
export type ReverseMovementInput = z.infer<typeof reverseMovementSchema>;

export const reserveSchema = z.object({
  id_articolo: id,
  id_sede: id,
  quantita: quantity,
  id_unita_prodotto: id.optional(),
  id_ordine_cliente: id.optional(),
  rif_tipo: code.optional(),
  rif_id: id.optional(),
});
export type ReserveInput = z.infer<typeof reserveSchema>;

export const releaseReservationSchema = z.object({
  id_riserva: id,
  motivo: z.string().trim().min(1).optional(),
});
export type ReleaseReservationInput = z.infer<typeof releaseReservationSchema>;
