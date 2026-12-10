import { describe, expect, it } from 'vitest';
import { can } from '../src/permissions.js';

describe('can', () => {
  it('mirrors COMMAND_PERMISSIONS', () => {
    expect(can('consultazione', 'MoveStock')).toBe(false);
    expect(can('tecnico_magazzino', 'MoveStock')).toBe(true);
    expect(can('logistica', 'BlockStock')).toBe(false);
    expect(can('amministratore', 'ReverseMovement')).toBe(true);
    expect(can(undefined, 'MoveStock')).toBe(false);
  });
});
