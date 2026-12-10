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
  ADMIN_READ,
  COMMAND_PERMISSIONS,
  type CommandName,
  canExecute,
  ROLES,
  type Role,
  roleHoldsScope,
  SCOPES,
  type Scope,
} from './permissions.js';
export { QTY_TOLERANCE, roundQty } from './quantity.js';
export {
  type CreateLocationInput,
  createLocationSchema,
  type GenerateLocationsInput,
  generateLocationsSchema,
  type ImportLocationsCsvInput,
  importLocationsCsvSchema,
  LOCATION_TYPES,
  type LocationType,
  MAX_LOCATION_CODE_LENGTH,
  MAX_LOCATIONS_PER_CALL,
  MAX_SHELF_NUMBER,
  type UpdateLocationInput,
  updateLocationSchema,
} from './schemas/locations.js';
export {
  MASTER_DATA_TYPES,
  type MasterDataOf,
  type MasterDataType,
  type UpsertMasterDataInput,
  upsertMasterDataSchema,
} from './schemas/master-data.js';
export {
  boundedText,
  canonicalCursorId,
  canonicalId,
  canonicalLimit,
  codeText,
  email,
  isIsoDateOrDateTime,
  isoDate,
  MAX_CODE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_QUANTITY,
  nonNegativeMeasure,
  positiveId,
  quantity,
} from './schemas/primitives.js';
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
