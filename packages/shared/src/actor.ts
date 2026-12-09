import type { Role, Scope } from './permissions.js';

export type Actor = {
  kind: 'utente' | 'integrazione' | 'sistema';
  userId: number;
  role?: Role;
  tokenId?: number;
  scopes?: readonly Scope[];
};

export type Origin = 'ui' | 'api' | 'mcp' | 'offline_sync' | 'import' | 'sistema';
