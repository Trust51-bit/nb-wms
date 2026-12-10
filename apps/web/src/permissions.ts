import { COMMAND_PERMISSIONS, type CommandName, type Role } from '@nbwms/shared';

/** Whether a role may run a command (mirrors the server; the server stays authoritative). */
export function can(ruolo: Role | undefined, comando: CommandName): boolean {
  return ruolo !== undefined && COMMAND_PERMISSIONS[comando].roles.includes(ruolo);
}
