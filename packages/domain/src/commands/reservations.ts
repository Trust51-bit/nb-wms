import type { DB } from '@nbwms/db';
import {
  DomainError,
  QTY_TOLERANCE,
  type ReserveInput,
  releaseReservationSchema,
  reserveSchema,
  roundQty,
} from '@nbwms/shared';
import type { Transaction } from 'kysely';
import { defineCommand } from '../engine.js';
import { isSerialArticle } from '../ledger/write.js';

// Reservations (R-22, design §Precisazioni 3 and 8). They write no stock movement, but the
// (article, site) pair is returned as touched so the CRM receives the new riservata/libera.

const SERIAL_QUANTITY = 1;
const ACTIVE = 'attiva';
const RELEASED = 'rilasciata';

export type ReserveResult = { id_riserva: number; stato: typeof ACTIVE };
export type ReleaseReservationResult = { id_riserva: number; stato: typeof RELEASED };

/** Reserves free available stock of one site, optionally a specific serial unit. */
export const Reserve = defineCommand({
  name: 'Reserve',
  schema: reserveSchema,
  run: async (trx, input, ctx) => {
    await checkSite(trx, input.id_sede);
    if (input.id_ordine_cliente !== undefined) await checkOrder(trx, input.id_ordine_cliente);
    if (await isSerialArticle(trx, input.id_articolo)) checkWholeUnits(input.quantita);
    if (input.id_unita_prodotto !== undefined) {
      await checkUnitReservable(trx, input, input.id_unita_prodotto);
    }
    await checkFreeQuantity(trx, input);
    const dopo = await trx
      .insertInto('RISERVA')
      .values({
        id_articolo: input.id_articolo,
        id_sede: input.id_sede,
        id_unita_prodotto: input.id_unita_prodotto ?? null,
        quantita: roundQty(input.quantita),
        id_ordine_cliente: input.id_ordine_cliente ?? null,
        rif_tipo: input.rif_tipo ?? null,
        rif_id: input.rif_id ?? null,
        creato_da: ctx.actor.userId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const result: ReserveResult = { id_riserva: dopo.id_riserva, stato: ACTIVE };
    return {
      result,
      audit: { entita: 'RISERVA', idEntita: dopo.id_riserva, dopo },
      touched: [{ idArticolo: input.id_articolo, idSede: input.id_sede }],
    };
  },
});

/** Releases an active reservation (attiva → rilasciata); `consumata` is for the DDT (M4). */
export const ReleaseReservation = defineCommand({
  name: 'ReleaseReservation',
  schema: releaseReservationSchema,
  run: async (trx, input) => {
    const prima = await trx
      .selectFrom('RISERVA')
      .selectAll()
      .where('id_riserva', '=', input.id_riserva)
      .executeTakeFirst();
    if (prima === undefined) {
      throw new DomainError('NON_TROVATO', 'Riserva non trovata.', {
        details: { id_riserva: input.id_riserva },
      });
    }
    if (prima.stato !== ACTIVE) {
      throw new DomainError(
        'RISERVA_NON_ATTIVA',
        `La riserva non è attiva (stato: ${prima.stato}).`,
        {
          details: { id_riserva: input.id_riserva, stato: prima.stato },
        },
      );
    }
    const chiuso_il = new Date().toISOString();
    await trx
      .updateTable('RISERVA')
      .set({ stato: RELEASED, chiuso_il })
      .where('id_riserva', '=', input.id_riserva)
      .execute();
    const result: ReleaseReservationResult = { id_riserva: input.id_riserva, stato: RELEASED };
    return {
      result,
      audit: {
        entita: 'RISERVA',
        idEntita: input.id_riserva,
        prima: { stato: prima.stato },
        dopo: { stato: RELEASED, chiuso_il, motivo: input.motivo ?? null },
      },
      touched: [{ idArticolo: prima.id_articolo, idSede: prima.id_sede }],
    };
  },
});

/** Serial articles are reserved in whole units. */
function checkWholeUnits(quantita: number): void {
  if (Number.isInteger(quantita)) return;
  throw new DomainError(
    'ERRORE_VALIDAZIONE',
    'Per un articolo a seriale la quantità deve essere un numero intero.',
    { fields: { quantita: 'Deve essere un numero intero per un articolo a seriale' } },
  );
}

async function checkSite(trx: Transaction<DB>, idSede: number): Promise<void> {
  const site = await trx
    .selectFrom('SEDE')
    .select('id_sede')
    .where('id_sede', '=', idSede)
    .executeTakeFirst();
  if (site !== undefined) return;
  throw new DomainError('RIFERIMENTO_MANCANTE', 'La sede indicata non esiste.', {
    fields: { id_sede: 'Sede non trovata' },
  });
}

const CANCELLED_ORDER = 'annullato';

async function checkOrder(trx: Transaction<DB>, idOrdine: number): Promise<void> {
  const order = await trx
    .selectFrom('ORDINE_CLIENTE')
    .select('stato')
    .where('id_ordine', '=', idOrdine)
    .executeTakeFirst();
  if (order === undefined) {
    throw new DomainError('RIFERIMENTO_MANCANTE', "L'ordine cliente indicato non esiste.", {
      fields: { id_ordine_cliente: 'Ordine cliente non trovato' },
    });
  }
  if (order.stato === CANCELLED_ORDER) {
    throw new DomainError(
      'ERRORE_VALIDAZIONE',
      "L'ordine cliente è annullato: non si può riservare merce.",
      {
        fields: { id_ordine_cliente: 'Ordine annullato' },
      },
    );
  }
}

/** A unit is reservable when it is available in the site and not reserved yet. */
async function checkUnitReservable(
  trx: Transaction<DB>,
  input: ReserveInput,
  idUnita: number,
): Promise<void> {
  if (input.quantita !== SERIAL_QUANTITY) {
    throw new DomainError('ERRORE_VALIDAZIONE', 'Per un esemplare la quantità è sempre 1.', {
      fields: { quantita: 'Deve essere 1 per un esemplare' },
    });
  }
  const unit = await trx
    .selectFrom('UNITA_PRODOTTO')
    .select(['id_articolo', 'presenza', 'id_sede', 'stato_stock'])
    .where('id_unita_prodotto', '=', idUnita)
    .executeTakeFirst();
  if (unit === undefined || unit.id_articolo !== input.id_articolo) {
    throw new DomainError('ESEMPLARE_NON_TROVATO', 'Esemplare non trovato per questo articolo.', {
      details: { id_unita_prodotto: idUnita },
    });
  }
  const available =
    unit.presenza === 'presente' &&
    unit.id_sede === input.id_sede &&
    unit.stato_stock === 'disponibile';
  if (!available) throw unitUnavailable(idUnita, 'non è disponibile in questa sede');
  const reserved = await trx
    .selectFrom('RISERVA')
    .select('id_riserva')
    .where('id_unita_prodotto', '=', idUnita)
    .where('stato', '=', ACTIVE)
    .executeTakeFirst();
  if (reserved !== undefined) throw unitUnavailable(idUnita, 'è già riservato');
}

function unitUnavailable(idUnita: number, reason: string): DomainError {
  return new DomainError('RISERVA_OLTRE_DISPONIBILE', `L'esemplare ${reason}.`, {
    details: { id_unita_prodotto: idUnita },
  });
}

/** R-22: the reservation fits in the free quantity (`libera`) of the same site. */
async function checkFreeQuantity(trx: Transaction<DB>, input: ReserveInput): Promise<void> {
  const row = await trx
    .selectFrom('V_DISPONIBILITA')
    .select('libera')
    .where('id_articolo', '=', input.id_articolo)
    .where('id_sede', '=', input.id_sede)
    .executeTakeFirst();
  const libera = roundQty(row?.libera ?? 0);
  if (roundQty(input.quantita) <= libera + QTY_TOLERANCE) return;
  throw new DomainError(
    'RISERVA_OLTRE_DISPONIBILE',
    `Quantità richiesta oltre la disponibilità libera della sede (libera: ${Math.max(libera, 0)}).`,
    { details: { richiesta: roundQty(input.quantita), libera } },
  );
}
