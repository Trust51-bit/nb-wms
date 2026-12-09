export const PACKAGE = '@nbwms/domain';
export {
  type BalanceChange,
  balanceChanges,
  CAUSALI,
  type Causale,
  type MovementInput,
  nextQuantity,
  STATI,
  type Stato,
  validateTransition,
} from './ledger/rules.js';
export {
  applyMovements,
  type LedgerContext,
  type LedgerResult,
  type StockPair,
} from './ledger/write.js';
