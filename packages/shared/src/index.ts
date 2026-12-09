export const PACKAGE = '@nbwms/shared';
export type { Actor, Origin } from './actor.js';
export { InvalidCodeError, normalizeCode } from './codes.js';
export type { ApiError, ApiOk, ApiResponse } from './envelope.js';
export {
  DomainError,
  type DomainErrorOptions,
  ERROR_CODES,
  type ErrorCode,
} from './errors.js';
export {
  COMMAND_PERMISSIONS,
  type CommandName,
  canExecute,
  ROLES,
  type Role,
  SCOPES,
  type Scope,
} from './permissions.js';
export { QTY_TOLERANCE, roundQty } from './quantity.js';
export {
  type AdjustAuthorizedInput,
  adjustAuthorizedSchema,
  type BlockStockInput,
  blockStockSchema,
  MIN_REASON_LENGTH,
  type MoveStockInput,
  moveStockSchema,
  type ReleaseReservationInput,
  type ReleaseStockInput,
  type ReserveInput,
  type ReverseMovementInput,
  releaseReservationSchema,
  releaseStockSchema,
  reserveSchema,
  reverseMovementSchema,
  STOCK_STATES,
  type StockState,
} from './schemas/stock.js';
export { z } from './zod.js';
