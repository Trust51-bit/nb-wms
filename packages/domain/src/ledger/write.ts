import type { DB } from '@nbwms/db';
import { type Actor, DomainError, type Origin, roundQty } from '@nbwms/shared';
import type { Transaction } from 'kysely';
import { loadReversibleMovement } from './reversal.js';
import {
  type BalanceChange,
  balanceChanges,
  type MovementInput,
  nextQuantity,
  type ResolvedMovement,
  resolveMovement,
  validateReversal,
  validateTransition,
} from './rules.js';
import { checkUnitRequirement, type Destination, loadUnit, moveUnit } from './units.js';

// The ledger is the only writer of MOVIMENTO_STOCK, SALDO_STOCK and the position/state
// columns of UNITA_PRODOTTO (CONTEXT §7 R-20; enforced by test/ledger/single-writer.test.ts).
//
// Balances are written as absolute values rounded with roundQty (never `quantita + ?`, T-05).
// A balance that reaches zero keeps its row at 0: the ledger never deletes from SALDO_STOCK,
// so the table only grows with (article, location, state) triples that were ever used.

/** An (article, site) pair whose stock changed. */
export type StockPair = { idArticolo: number; idSede: number };

export type LedgerContext = { actor: Actor; origin: Origin; idempotencyKey: string };

export type LedgerResult = { movementIds: number[]; touched: StockPair[] };

type LocationRow = Destination & { codice: string };
type Locations = { da: LocationRow | undefined; a: LocationRow | undefined };

/**
 * Applies movements in order inside the caller's transaction. Any rule failure throws a
 * DomainError; the caller's transaction rollback then discards everything written so far.
 */
export async function applyMovements(
  trx: Transaction<DB>,
  ctx: LedgerContext,
  movements: readonly MovementInput[],
): Promise<LedgerResult> {
  const movementIds: number[] = [];
  const pairs: StockPair[] = [];
  for (const [index, input] of movements.entries()) {
    const written = await applyMovement(trx, ctx, input, index + 1);
    movementIds.push(written.id);
    pairs.push(...written.pairs);
  }
  return { movementIds, touched: distinctPairs(pairs) };
}

async function applyMovement(
  trx: Transaction<DB>,
  ctx: LedgerContext,
  input: MovementInput,
  sequence: number,
): Promise<{ id: number; pairs: StockPair[] }> {
  await validate(trx, input);
  const m = resolveMovement(input);
  checkUnitRequirement(m, await isSerialArticle(trx, m.idArticolo));
  const locations = await loadLocations(trx, m);
  if (m.motivoBlocco !== undefined) await checkBlockReasonExists(trx, m.motivoBlocco);
  if (m.idUnitaProdotto !== undefined) {
    const unit = await loadUnit(trx, { ...m, idUnitaProdotto: m.idUnitaProdotto });
    await moveUnit(trx, m, unit, locations.a);
  }
  for (const change of balanceChanges(input)) {
    await writeBalance(trx, m.idArticolo, change);
  }
  // R-19: the movement belongs to the site of its location(s).
  const site = (locations.da ?? locations.a)?.id_sede;
  if (site === undefined) throw new Error('Ledger invariant: a movement has at least one location');
  const id = await insertMovement(trx, ctx, m, site, `${ctx.idempotencyKey}#${sequence}`);
  return { id, pairs: pairsOf(m.idArticolo, locations) };
}

/** Normal movements follow the transition table; reversals must invert their original. */
async function validate(trx: Transaction<DB>, input: MovementInput): Promise<void> {
  if (input.idMovimentoStornato === undefined) {
    validateTransition(input);
    return;
  }
  validateReversal(input, await loadReversibleMovement(trx, input.idMovimentoStornato));
}

function pairsOf(idArticolo: number, locations: Locations): StockPair[] {
  return [locations.da, locations.a].flatMap((location) =>
    location === undefined ? [] : [{ idArticolo, idSede: location.id_sede }],
  );
}

function distinctPairs(pairs: readonly StockPair[]): StockPair[] {
  const seen = new Set<string>();
  return pairs.filter((pair) => {
    const key = `${pair.idArticolo}:${pair.idSede}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Whether the article is managed by serial unit; NON_TROVATO for an unknown article. */
export async function isSerialArticle(trx: Transaction<DB>, idArticolo: number): Promise<boolean> {
  const row = await trx
    .selectFrom('ARTICOLO')
    .leftJoin('ARTICOLO_WMS', 'ARTICOLO_WMS.id_articolo', 'ARTICOLO.id_articolo')
    .select('ARTICOLO_WMS.gestione')
    .where('ARTICOLO.id_articolo', '=', idArticolo)
    .executeTakeFirst();
  if (row === undefined) {
    throw new DomainError('NON_TROVATO', 'Articolo non trovato.', {
      details: { id_articolo: idArticolo },
    });
  }
  // An article without the WMS extension is managed by quantity (the column default).
  return row.gestione === 'seriale';
}

async function loadLocations(trx: Transaction<DB>, m: ResolvedMovement): Promise<Locations> {
  const da =
    m.idUbicazioneDa === undefined ? undefined : await loadUsableLocation(trx, m.idUbicazioneDa);
  if (m.idUbicazioneA === undefined) return { da, a: undefined };
  if (m.idUbicazioneA === m.idUbicazioneDa) return { da, a: da };
  const a = await loadUsableLocation(trx, m.idUbicazioneA);
  if (da !== undefined && da.id_sede !== a.id_sede) {
    // M1 covers intra-site movements only (R-23); inter-site transfers via transit come later.
    throw new DomainError(
      'TRANSIZIONE_NON_AMMESSA',
      "Trasferimento tra sedi non ammesso: i trasferimenti tra sedi passano dall'ubicazione di transito.",
      { details: { id_sede_da: da.id_sede, id_sede_a: a.id_sede } },
    );
  }
  return { da, a };
}

async function loadUsableLocation(
  trx: Transaction<DB>,
  idUbicazione: number,
): Promise<LocationRow> {
  const row = await trx
    .selectFrom('UBICAZIONE')
    .select(['id_ubicazione', 'id_sede', 'codice', 'attiva', 'bloccata'])
    .where('id_ubicazione', '=', idUbicazione)
    .executeTakeFirst();
  if (row === undefined) {
    throw new DomainError('NON_TROVATO', 'Ubicazione non trovata.', {
      details: { id_ubicazione: idUbicazione },
    });
  }
  if (row.attiva !== 1) {
    throw new DomainError('UBICAZIONE_NON_ATTIVA', `L'ubicazione ${row.codice} non è attiva.`, {
      details: { id_ubicazione: idUbicazione },
    });
  }
  if (row.bloccata === 1) {
    throw new DomainError('UBICAZIONE_BLOCCATA', `L'ubicazione ${row.codice} è bloccata.`, {
      details: { id_ubicazione: idUbicazione },
    });
  }
  return { id_ubicazione: row.id_ubicazione, id_sede: row.id_sede, codice: row.codice };
}

async function checkBlockReasonExists(trx: Transaction<DB>, codice: string): Promise<void> {
  const row = await trx
    .selectFrom('MOTIVO_BLOCCO')
    .select('codice')
    .where('codice', '=', codice)
    .where('attivo', '=', 1)
    .executeTakeFirst();
  if (row === undefined) {
    throw new DomainError('ERRORE_VALIDAZIONE', 'Motivo di blocco sconosciuto o non attivo.', {
      fields: { motivo_blocco: 'Motivo di blocco non valido' },
    });
  }
}

/** Reads the balance, computes the new absolute value and writes it (R-21 inside nextQuantity). */
async function writeBalance(
  trx: Transaction<DB>,
  idArticolo: number,
  change: BalanceChange,
): Promise<void> {
  const key = {
    id_articolo: idArticolo,
    id_ubicazione: change.idUbicazione,
    stato_stock: change.stato,
  };
  const current = await trx
    .selectFrom('SALDO_STOCK')
    .select('quantita')
    .where('id_articolo', '=', key.id_articolo)
    .where('id_ubicazione', '=', key.id_ubicazione)
    .where('stato_stock', '=', key.stato_stock)
    .executeTakeFirst();
  // Read-then-write is safe: all transactions are serialized on SQLite (C-28, T-06).
  const quantita = nextQuantity(current?.quantita ?? 0, change.delta);
  const aggiornato_il = new Date().toISOString();
  if (current === undefined) {
    await trx
      .insertInto('SALDO_STOCK')
      .values({ ...key, quantita, aggiornato_il })
      .execute();
    return;
  }
  await trx
    .updateTable('SALDO_STOCK')
    .set({ quantita, aggiornato_il })
    .where('id_articolo', '=', key.id_articolo)
    .where('id_ubicazione', '=', key.id_ubicazione)
    .where('stato_stock', '=', key.stato_stock)
    .execute();
}

async function insertMovement(
  trx: Transaction<DB>,
  ctx: LedgerContext,
  m: ResolvedMovement,
  idSede: number,
  chiave: string,
): Promise<number> {
  const row = await trx
    .insertInto('MOVIMENTO_STOCK')
    .values({
      tipo: m.tipo,
      id_articolo: m.idArticolo,
      id_unita_prodotto: m.idUnitaProdotto ?? null,
      quantita: roundQty(m.quantita),
      id_sede: idSede,
      id_ubicazione_da: m.idUbicazioneDa ?? null,
      id_ubicazione_a: m.idUbicazioneA ?? null,
      stato_da: m.statoDa ?? null,
      stato_a: m.statoA ?? null,
      motivo_blocco: m.motivoBlocco ?? null,
      rif_tipo: m.rifTipo ?? null,
      rif_id: m.rifId ?? null,
      id_movimento_stornato: m.idMovimentoStornato ?? null,
      id_utente: ctx.actor.userId,
      origine: ctx.origin,
      chiave_idempotenza: chiave,
      nota: m.nota ?? null,
    })
    .returning('id_movimento')
    .executeTakeFirstOrThrow();
  return row.id_movimento;
}
