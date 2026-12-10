export const PACKAGE = '@nbwms/domain';
export { type AnomalyInput, openAnomaly } from './anomalies.js';
export {
  CreateLocation,
  GenerateLocations,
  type GenerateLocationsResult,
  generatedLocationCodes,
  ImportLocationsCsv,
  type ImportLocationsResult,
  UpdateLocation,
} from './commands/locations.js';
export { UpsertMasterData, type UpsertMasterDataResult } from './commands/master-data.js';
export type { MovementResult } from './commands/movement.js';
export {
  ReleaseReservation,
  type ReleaseReservationResult,
  Reserve,
  type ReserveResult,
} from './commands/reservations.js';
export { ReverseMovement, type ReverseResult } from './commands/reverse.js';
export { AdjustAuthorized, BlockStock, MoveStock, ReleaseStock } from './commands/stock.js';
export { checkUncoveredReservations } from './commands/uncovered.js';
export { DEMO_ACTIVE_KEY, DEMO_VERSION_KEY, type DemoDeps, seedDemo } from './demo/seed.js';
export {
  type AuditInfo,
  assertCanExecute,
  type CommandContext,
  type CommandDef,
  type CommandOutcome,
  defineCommand,
  executeCommand,
} from './engine.js';
export {
  type BalanceDivergence,
  type ReconcileReport,
  reconcileBalances,
} from './jobs/reconcile.js';
export {
  type BalanceChange,
  balanceChanges,
  CAUSALI,
  type Causale,
  inverseOf,
  type MovementInput,
  needsBlockReason,
  nextQuantity,
  STATI,
  type Stato,
  validateReversal,
  validateTransition,
} from './ledger/rules.js';
export {
  applyMovements,
  type LedgerContext,
  type LedgerResult,
  type StockPair,
} from './ledger/write.js';
export { enqueueStockChanged, STOCK_CHANGED_EVENT, type StockChangedPayload } from './outbox.js';
export { listAnomalies } from './queries/anomalies.js';
export { dashboardOf } from './queries/dashboard.js';
export {
  listArticles,
  listCustomers,
  listOrders,
  listSites,
  listSuppliers,
  orderDetail,
} from './queries/master-data.js';
export { containsAny, decodeCursor, type Page, pageOf } from './queries/paging.js';
export { outboxStatus } from './queries/system.js';
export { listUnits } from './queries/units.js';
