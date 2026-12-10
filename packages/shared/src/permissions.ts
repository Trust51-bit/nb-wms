import type { Actor } from './actor.js';

export const ROLES = ['amministratore', 'tecnico_magazzino', 'logistica', 'consultazione'] as const;
export type Role = (typeof ROLES)[number];

export const SCOPES = [
  'wms:read',
  'wms:receive',
  'wms:control',
  'wms:stock',
  'wms:pick',
  'wms:ddt',
  'wms:inventory',
  'wms:reorder',
  'wms:dock',
  'wms:labels',
  'wms:export',
  'wms:admin',
  'wms:anagrafiche',
] as const;
export type Scope = (typeof SCOPES)[number];

export type CommandName =
  | 'CreateLocation'
  | 'UpdateLocation'
  | 'GenerateLocations'
  | 'ImportLocationsCsv'
  | 'MoveStock'
  | 'BlockStock'
  | 'ReleaseStock'
  | 'AdjustAuthorized'
  | 'ReverseMovement'
  | 'Reserve'
  | 'ReleaseReservation'
  | 'UpsertMasterData';

type Permission = { roles: Role[]; scope: Scope };

const ADMIN_ONLY: Permission['roles'] = ['amministratore'];
const STOCK_HANDLERS: Permission['roles'] = ['amministratore', 'tecnico_magazzino', 'logistica'];
const STOCK_DECIDERS: Permission['roles'] = ['amministratore', 'tecnico_magazzino'];

/** Roles per CONTEXT section 5.6; token scopes per the M1 design (clarification 6). */
export const COMMAND_PERMISSIONS: Record<CommandName, Permission> = {
  CreateLocation: { roles: ADMIN_ONLY, scope: 'wms:admin' },
  UpdateLocation: { roles: ADMIN_ONLY, scope: 'wms:admin' },
  GenerateLocations: { roles: ADMIN_ONLY, scope: 'wms:admin' },
  ImportLocationsCsv: { roles: ADMIN_ONLY, scope: 'wms:admin' },
  MoveStock: { roles: STOCK_HANDLERS, scope: 'wms:stock' },
  BlockStock: { roles: STOCK_DECIDERS, scope: 'wms:stock' },
  ReleaseStock: { roles: STOCK_DECIDERS, scope: 'wms:stock' },
  AdjustAuthorized: { roles: ADMIN_ONLY, scope: 'wms:admin' },
  ReverseMovement: { roles: ADMIN_ONLY, scope: 'wms:admin' },
  Reserve: { roles: STOCK_HANDLERS, scope: 'wms:stock' },
  ReleaseReservation: { roles: STOCK_HANDLERS, scope: 'wms:stock' },
  UpsertMasterData: { roles: ADMIN_ONLY, scope: 'wms:anagrafiche' },
};

/** Whether the actor may run the command: the system always, users by role, tokens by scope. */
export function canExecute(actor: Actor, command: CommandName): boolean {
  if (actor.kind === 'sistema') return true;
  const permission = COMMAND_PERMISSIONS[command];
  if (actor.kind === 'integrazione') return actor.scopes?.includes(permission.scope) ?? false;
  return actor.role !== undefined && permission.roles.includes(actor.role);
}

/** Scope of administrator-only read endpoints (integration tokens, system status). */
export const ADMIN_READ = 'wms:admin' as const satisfies Scope;

/**
 * Whether a user role may use `scope`: read for everyone, admin for the administrator only,
 * any other scope when the role may run at least one command that needs it.
 */
export function roleHoldsScope(role: Role | undefined, scope: Scope): boolean {
  if (role === undefined) return false;
  if (scope === 'wms:read') return true;
  if (scope === 'wms:admin') return role === 'amministratore';
  return Object.values(COMMAND_PERMISSIONS).some(
    (permission) => permission.scope === scope && permission.roles.includes(role),
  );
}
