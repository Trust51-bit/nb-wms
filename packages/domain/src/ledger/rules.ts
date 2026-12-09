import { DomainError, QTY_TOLERANCE, roundQty, STOCK_STATES, type StockState } from '@nbwms/shared';

// Pure ledger rules: which movements are allowed and how they change balances.
// Source: comments on MOVIMENTO_STOCK in db/schema_wms_unificato_v3.sql, CONTEXT §7 R-21, R-23.

export const CAUSALI = [
  'INBOUND',
  'OUTBOUND',
  'TRANSFER',
  'STOCK_BLOCK',
  'STOCK_RELEASE',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
] as const;
export type Causale = (typeof CAUSALI)[number];

export const STATI = STOCK_STATES;
export type Stato = StockState;

/** One stock movement as requested by a command (before the ledger resolves sites). */
export type MovementInput = {
  tipo: Causale;
  idArticolo: number;
  idUnitaProdotto?: number;
  /**
   * Optimistic lock on UNITA_PRODOTTO: the version the caller saw. When omitted the
   * version read inside the transaction is used.
   */
  versioneUnita?: number;
  quantita: number;
  idUbicazioneDa?: number;
  idUbicazioneA?: number;
  statoDa?: Stato;
  statoA?: Stato;
  motivoBlocco?: string;
  idMovimentoStornato?: number;
  rifTipo?: string;
  rifId?: number;
  nota?: string;
};

/** A movement after defaults are applied: in-place blocks and releases, transfer states. */
export type ResolvedMovement = Omit<
  MovementInput,
  'idUbicazioneDa' | 'idUbicazioneA' | 'statoDa' | 'statoA'
> & {
  idUbicazioneDa: number | undefined;
  idUbicazioneA: number | undefined;
  statoDa: Stato | undefined;
  statoA: Stato | undefined;
};

export type BalanceChange = { idUbicazione: number; stato: Stato; delta: number };

type Side = 'required' | 'absent';
type TransitionRule = {
  da: Side;
  a: Side;
  statoDa?: readonly Stato[];
  statoA?: readonly Stato[];
  sameState?: boolean;
};

const ANY_STATE = STATI;

const TRANSITIONS: Record<Causale, TransitionRule> = {
  INBOUND: { da: 'absent', a: 'required', statoA: ['controllo'] },
  OUTBOUND: { da: 'required', a: 'absent', statoDa: ANY_STATE },
  TRANSFER: { da: 'required', a: 'required', statoDa: ANY_STATE, sameState: true },
  STOCK_BLOCK: {
    da: 'required',
    a: 'required',
    statoDa: ['controllo', 'disponibile'],
    statoA: ['bloccato'],
  },
  STOCK_RELEASE: {
    da: 'required',
    a: 'required',
    statoDa: ['controllo', 'bloccato'],
    statoA: ['disponibile'],
  },
  ADJUSTMENT_IN: { da: 'absent', a: 'required', statoA: ANY_STATE },
  ADJUSTMENT_OUT: { da: 'required', a: 'absent', statoDa: ANY_STATE },
};

/** Causali that may stay in the same location (destination defaults to the source). */
const IN_PLACE: readonly Causale[] = ['STOCK_BLOCK', 'STOCK_RELEASE'];

/** Fills the defaults: in-place blocks/releases and the unchanged state of a transfer. */
export function resolveMovement(m: MovementInput): ResolvedMovement {
  const inPlace = IN_PLACE.includes(m.tipo) && m.idUbicazioneA === undefined;
  const keepsState = m.tipo === 'TRANSFER' && m.statoA === undefined;
  return {
    ...m,
    idUbicazioneDa: m.idUbicazioneDa,
    idUbicazioneA: inPlace ? m.idUbicazioneDa : m.idUbicazioneA,
    statoDa: m.statoDa,
    statoA: keepsState ? m.statoDa : m.statoA,
  };
}

function notAllowed(m: Pick<MovementInput, 'tipo'>, reason: string): DomainError {
  return new DomainError('TRANSIZIONE_NON_AMMESSA', `Movimento ${m.tipo} non ammesso: ${reason}.`, {
    details: { tipo: m.tipo },
  });
}

function checkSide(
  m: Pick<MovementInput, 'tipo'>,
  side: Side,
  value: unknown,
  label: string,
): void {
  if (side === 'required' && value === undefined) throw notAllowed(m, `manca ${label}`);
  if (side === 'absent' && value !== undefined) throw notAllowed(m, `${label} non previsto`);
}

function checkState(
  m: Pick<MovementInput, 'tipo'>,
  allowed: readonly Stato[] | undefined,
  value: Stato | undefined,
  label: string,
): void {
  checkSide(m, allowed === undefined ? 'absent' : 'required', value, label);
  if (allowed !== undefined && value !== undefined && !allowed.includes(value)) {
    throw notAllowed(m, `${label} '${value}' non valido`);
  }
}

/** Rejects quantities that are not finite or round to zero or less. */
function checkQuantity(quantita: number): void {
  if (!Number.isFinite(quantita) || roundQty(quantita) <= 0) {
    throw new DomainError('ERRORE_VALIDAZIONE', 'La quantità deve essere maggiore di zero.', {
      fields: { quantita: 'Deve essere maggiore di zero' },
    });
  }
}

/** Throws TRANSIZIONE_NON_AMMESSA unless the movement matches its causale's shape. */
export function validateTransition(input: MovementInput): void {
  checkQuantity(input.quantita);
  const m = resolveMovement(input);
  const rule = TRANSITIONS[m.tipo];
  checkSide(m, rule.da, m.idUbicazioneDa, "l'ubicazione di partenza");
  checkSide(m, rule.a, m.idUbicazioneA, "l'ubicazione di arrivo");
  checkState(m, rule.statoDa, m.statoDa, 'lo stato di partenza');
  checkState(m, rule.sameState ? ANY_STATE : rule.statoA, m.statoA, 'lo stato di arrivo');
  if (rule.sameState && m.statoA !== m.statoDa) throw notAllowed(m, 'lo stato non può cambiare');
  if (m.tipo === 'TRANSFER' && m.idUbicazioneA === m.idUbicazioneDa) {
    throw notAllowed(m, "l'ubicazione di arrivo coincide con quella di partenza");
  }
  checkBlockReason(m);
}

/**
 * Stock that becomes `bloccato` always carries a reason; a movement that keeps it
 * blocked (e.g. a transfer between blocked locations) inherits the existing one.
 */
export function needsBlockReason(input: MovementInput): boolean {
  return entersBlocked(resolveMovement(input));
}

function entersBlocked(m: ResolvedMovement): boolean {
  return m.statoA === 'bloccato' && m.statoDa !== 'bloccato';
}

function checkBlockReason(m: ResolvedMovement): void {
  if (entersBlocked(m) && m.motivoBlocco === undefined) {
    throw notAllowed(m, 'manca il motivo del blocco');
  }
  if (m.motivoBlocco !== undefined && m.statoA !== 'bloccato') {
    throw notAllowed(m, 'il motivo del blocco vale solo per merce bloccata');
  }
}

/** Entries and exits reverse into each other; the other causali keep their type. */
const INVERSE_CAUSALE: Record<Causale, Causale> = {
  INBOUND: 'OUTBOUND',
  OUTBOUND: 'INBOUND',
  ADJUSTMENT_IN: 'ADJUSTMENT_OUT',
  ADJUSTMENT_OUT: 'ADJUSTMENT_IN',
  TRANSFER: 'TRANSFER',
  STOCK_BLOCK: 'STOCK_BLOCK',
  STOCK_RELEASE: 'STOCK_RELEASE',
};

/** The movement that undoes `original` (R-20): same goods, source and destination swapped. */
export function inverseOf(original: MovementInput): MovementInput {
  const m = resolveMovement(original);
  return {
    tipo: INVERSE_CAUSALE[m.tipo],
    idArticolo: m.idArticolo,
    ...(m.idUnitaProdotto === undefined ? {} : { idUnitaProdotto: m.idUnitaProdotto }),
    quantita: roundQty(m.quantita),
    ...(m.idUbicazioneA === undefined ? {} : { idUbicazioneDa: m.idUbicazioneA }),
    ...(m.idUbicazioneDa === undefined ? {} : { idUbicazioneA: m.idUbicazioneDa }),
    ...(m.statoA === undefined ? {} : { statoDa: m.statoA }),
    ...(m.statoDa === undefined ? {} : { statoA: m.statoDa }),
  };
}

const REVERSAL_KEYS = [
  'tipo',
  'idArticolo',
  'idUnitaProdotto',
  'idUbicazioneDa',
  'idUbicazioneA',
  'statoDa',
  'statoA',
] as const;

/**
 * A reversal is validated against the movement it reverses, not the transition table:
 * it must be its exact inverse (R-20). Balances (R-21) and locations are still checked
 * by the ledger when it is applied.
 */
export function validateReversal(input: MovementInput, original: MovementInput): void {
  checkQuantity(input.quantita);
  const m = resolveMovement(input);
  const expected = resolveMovement(inverseOf(original));
  const differs =
    REVERSAL_KEYS.some((key) => m[key] !== expected[key]) ||
    roundQty(m.quantita) !== expected.quantita;
  if (differs) throw notAllowed(m, 'lo storno deve essere esattamente opposto al movimento');
  checkBlockReason(m);
}

/** Balance deltas of a validated movement: minus at the source, plus at the destination. */
export function balanceChanges(input: MovementInput): BalanceChange[] {
  const m = resolveMovement(input);
  const quantity = roundQty(m.quantita);
  const changes: BalanceChange[] = [];
  if (m.idUbicazioneDa !== undefined && m.statoDa !== undefined) {
    changes.push({ idUbicazione: m.idUbicazioneDa, stato: m.statoDa, delta: -quantity });
  }
  if (m.idUbicazioneA !== undefined && m.statoA !== undefined) {
    changes.push({ idUbicazione: m.idUbicazioneA, stato: m.statoA, delta: quantity });
  }
  return changes;
}

/** New absolute balance, rounded to 3 decimals; R-21: never below zero. */
export function nextQuantity(current: number, delta: number): number {
  const next = roundQty(current + delta);
  if (next < -QTY_TOLERANCE) {
    throw new DomainError('SALDO_INSUFFICIENTE', 'Quantità insufficiente in giacenza.', {
      details: { saldo: roundQty(current), richiesto: roundQty(-delta) },
    });
  }
  return Math.max(next, 0);
}
