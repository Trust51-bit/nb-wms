export const PACKAGE = '@nbwms/domain';
export { type AnomalyInput, openAnomaly } from './anomalies.js';
export {
  type AuditInfo,
  type CommandContext,
  type CommandDef,
  type CommandOutcome,
  defineCommand,
  executeCommand,
} from './engine.js';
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
export { enqueueStockChanged, STOCK_CHANGED_EVENT, type StockChangedPayload } from './outbox.js';
