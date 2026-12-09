import type { DB } from '@nbwms/db';
import { DomainError } from '@nbwms/shared';
import type { Transaction } from 'kysely';
import type { ResolvedMovement } from './rules.js';

// Serial units (UNITA_PRODOTTO): position and state follow the ledger, with an
// optimistic lock on `versione` (CONTEXT §5.4, design §Precisazioni 3).
// Only the ledger writes these columns.

export type UnitRow = {
  id_unita_prodotto: number;
  id_articolo: number;
  presenza: string;
  id_ubicazione: number | null;
  stato_stock: string | null;
  motivo_blocco: string | null;
  versione: number;
};

export type Destination = { id_ubicazione: number; id_sede: number };

const SERIAL_QUANTITY = 1;

/** Serial articles need a unit and quantity 1; quantity articles must not name a unit. */
export function checkUnitRequirement(m: ResolvedMovement, isSerial: boolean): void {
  if (!isSerial) {
    if (m.idUnitaProdotto !== undefined) {
      throw new DomainError('ERRORE_VALIDAZIONE', "L'articolo non è gestito a seriale.", {
        fields: { id_unita_prodotto: 'Non previsto per un articolo gestito a quantità' },
      });
    }
    return;
  }
  if (m.idUnitaProdotto === undefined) {
    throw new DomainError(
      'ESEMPLARE_RICHIESTO',
      "Per un articolo a seriale indicare l'esemplare.",
      {
        fields: { id_unita_prodotto: 'Obbligatorio per gli articoli a seriale' },
      },
    );
  }
  if (m.quantita !== SERIAL_QUANTITY) {
    throw new DomainError('ERRORE_VALIDAZIONE', 'Per un esemplare la quantità è sempre 1.', {
      fields: { quantita: 'Deve essere 1 per un esemplare' },
    });
  }
}

/** Reads the unit and checks it is where the movement starts (or out of stock for an entry). */
export async function loadUnit(
  trx: Transaction<DB>,
  m: ResolvedMovement & { idUnitaProdotto: number },
): Promise<UnitRow> {
  const unit = await trx
    .selectFrom('UNITA_PRODOTTO')
    .select([
      'id_unita_prodotto',
      'id_articolo',
      'presenza',
      'id_ubicazione',
      'stato_stock',
      'motivo_blocco',
      'versione',
    ])
    .where('id_unita_prodotto', '=', m.idUnitaProdotto)
    .executeTakeFirst();
  if (unit === undefined || unit.id_articolo !== m.idArticolo) {
    throw new DomainError('ESEMPLARE_NON_TROVATO', 'Esemplare non trovato per questo articolo.', {
      details: { id_unita_prodotto: m.idUnitaProdotto },
    });
  }
  checkUnitPosition(m, unit);
  return unit;
}

function checkUnitPosition(m: ResolvedMovement, unit: UnitRow): void {
  if (m.idUbicazioneDa === undefined) {
    if (unit.id_ubicazione !== null) {
      throw new DomainError('TRANSIZIONE_NON_AMMESSA', "L'esemplare è già in giacenza.", {
        details: { id_unita_prodotto: unit.id_unita_prodotto },
      });
    }
    return;
  }
  const inPlace =
    unit.presenza === 'presente' &&
    unit.id_ubicazione === m.idUbicazioneDa &&
    unit.stato_stock === m.statoDa;
  if (!inPlace) {
    throw new DomainError(
      'ESEMPLARE_NON_TROVATO',
      "L'esemplare non si trova nell'ubicazione e nello stato indicati.",
      { details: { id_unita_prodotto: unit.id_unita_prodotto } },
    );
  }
}

function positionAfter(m: ResolvedMovement, unit: UnitRow, destination: Destination | undefined) {
  if (destination === undefined) {
    return {
      presenza: 'uscito',
      id_ubicazione: null,
      id_sede: null,
      stato_stock: null,
      motivo_blocco: null,
    };
  }
  const blocked = m.statoA === 'bloccato';
  return {
    presenza: 'presente',
    id_ubicazione: destination.id_ubicazione,
    id_sede: destination.id_sede,
    stato_stock: m.statoA ?? null,
    motivo_blocco: blocked ? (m.motivoBlocco ?? unit.motivo_blocco) : null,
  };
}

/** Moves the unit with the optimistic lock; a stale version raises CONFLITTO_VERSIONE. */
export async function moveUnit(
  trx: Transaction<DB>,
  m: ResolvedMovement,
  unit: UnitRow,
  destination: Destination | undefined,
): Promise<void> {
  const expectedVersion = m.versioneUnita ?? unit.versione;
  const result = await trx
    .updateTable('UNITA_PRODOTTO')
    .set((eb) => ({ ...positionAfter(m, unit, destination), versione: eb('versione', '+', 1) }))
    .where('id_unita_prodotto', '=', unit.id_unita_prodotto)
    .where('versione', '=', expectedVersion)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) {
    throw new DomainError(
      'CONFLITTO_VERSIONE',
      "L'esemplare è stato modificato da un'altra operazione: ricaricare e riprovare.",
      { details: { id_unita_prodotto: unit.id_unita_prodotto, versione_attesa: expectedVersion } },
    );
  }
}
