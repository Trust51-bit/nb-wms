import {
  adjustAuthorizedSchema,
  blockStockSchema,
  moveStockSchema,
  releaseStockSchema,
} from '@nbwms/shared';
import { defineCommand } from '../engine.js';
import { unitOf, writeMovement } from './movement.js';

// Stock commands of M1 (design §Obiettivi 2). Each writes one movement through the ledger,
// which enforces transitions, R-21, R-23 (intra-site only) and serial units.

/** TRANSFER within one site; the state does not change (R-23). */
export const MoveStock = defineCommand({
  name: 'MoveStock',
  schema: moveStockSchema,
  run: (trx, input, ctx) =>
    writeMovement(trx, ctx, {
      tipo: 'TRANSFER',
      idArticolo: input.id_articolo,
      ...unitOf(input),
      quantita: input.quantita,
      idUbicazioneDa: input.id_ubicazione_da,
      idUbicazioneA: input.id_ubicazione_a,
      statoDa: input.stato,
    }),
});

/** STOCK_BLOCK in place with a block reason and a mandatory note; C-29 check afterwards. */
export const BlockStock = defineCommand({
  name: 'BlockStock',
  schema: blockStockSchema,
  run: (trx, input, ctx) =>
    writeMovement(
      trx,
      ctx,
      {
        tipo: 'STOCK_BLOCK',
        idArticolo: input.id_articolo,
        ...unitOf(input),
        quantita: input.quantita,
        idUbicazioneDa: input.id_ubicazione,
        statoDa: input.stato_da,
        statoA: 'bloccato',
        motivoBlocco: input.motivo_blocco,
        nota: input.nota,
      },
      { checkReservations: true },
    ),
});

/** STOCK_RELEASE in place: blocked or under-control stock becomes available. */
export const ReleaseStock = defineCommand({
  name: 'ReleaseStock',
  schema: releaseStockSchema,
  run: (trx, input, ctx) =>
    writeMovement(trx, ctx, {
      tipo: 'STOCK_RELEASE',
      idArticolo: input.id_articolo,
      ...unitOf(input),
      quantita: input.quantita,
      idUbicazioneDa: input.id_ubicazione,
      statoDa: input.stato_da,
      statoA: 'disponibile',
    }),
});

/** ADJUSTMENT_IN / ADJUSTMENT_OUT with a mandatory motivo (admin only); C-29 after an exit. */
export const AdjustAuthorized = defineCommand({
  name: 'AdjustAuthorized',
  schema: adjustAuthorizedSchema,
  run: (trx, input, ctx) => {
    const common = {
      tipo: input.tipo,
      idArticolo: input.id_articolo,
      ...unitOf(input),
      quantita: input.quantita,
      nota: input.motivo,
    };
    if (input.tipo === 'ADJUSTMENT_IN') {
      return writeMovement(trx, ctx, {
        ...common,
        idUbicazioneA: input.id_ubicazione,
        statoA: input.stato,
        ...(input.motivo_blocco === undefined ? {} : { motivoBlocco: input.motivo_blocco }),
      });
    }
    return writeMovement(
      trx,
      ctx,
      { ...common, idUbicazioneDa: input.id_ubicazione, statoDa: input.stato },
      { checkReservations: true },
    );
  },
});
