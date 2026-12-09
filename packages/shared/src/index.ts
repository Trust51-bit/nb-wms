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
export { z } from './zod.js';
