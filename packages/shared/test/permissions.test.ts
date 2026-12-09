import { describe, expect, it } from 'vitest';
import { type Actor, COMMAND_PERMISSIONS, type CommandName, canExecute } from '../src/index.js';

const user = (role: NonNullable<Actor['role']>): Actor => ({ kind: 'utente', userId: 2, role });
const token = (scopes: NonNullable<Actor['scopes']>): Actor => ({
  kind: 'integrazione',
  userId: 3,
  tokenId: 1,
  scopes,
});

describe('canExecute', () => {
  it('lets tecnico_magazzino move stock but not adjust it', () => {
    expect(canExecute(user('tecnico_magazzino'), 'MoveStock')).toBe(true);
    expect(canExecute(user('tecnico_magazzino'), 'AdjustAuthorized')).toBe(false);
  });

  it('gives consultazione no command', () => {
    for (const command of Object.keys(COMMAND_PERMISSIONS) as CommandName[]) {
      expect(canExecute(user('consultazione'), command)).toBe(false);
    }
  });

  it('lets amministratore run every command', () => {
    for (const command of Object.keys(COMMAND_PERMISSIONS) as CommandName[]) {
      expect(canExecute(user('amministratore'), command)).toBe(true);
    }
  });

  it('refuses Reserve to a token holding only wms:read', () => {
    expect(canExecute(token(['wms:read']), 'Reserve')).toBe(false);
  });

  it('lets a wms:stock token reserve', () => {
    expect(canExecute(token(['wms:stock']), 'Reserve')).toBe(true);
  });

  it('lets a wms:anagrafiche token upsert master data', () => {
    expect(canExecute(token(['wms:anagrafiche']), 'UpsertMasterData')).toBe(true);
  });

  it('restricts UpsertMasterData to amministratore among human roles', () => {
    expect(canExecute(user('logistica'), 'UpsertMasterData')).toBe(false);
    expect(canExecute(user('tecnico_magazzino'), 'UpsertMasterData')).toBe(false);
  });

  it('refuses a user actor without a role', () => {
    expect(canExecute({ kind: 'utente', userId: 2 }, 'MoveStock')).toBe(false);
  });

  it('lets the system actor run every command', () => {
    for (const command of Object.keys(COMMAND_PERMISSIONS) as CommandName[]) {
      expect(canExecute({ kind: 'sistema', userId: 1 }, command)).toBe(true);
    }
  });
});
