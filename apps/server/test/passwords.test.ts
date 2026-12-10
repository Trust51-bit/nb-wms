import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/passwords.js';

describe('passwords', () => {
  it('hashes and verifies', async () => {
    const stored = await hashPassword('segreta');
    expect(stored).toMatch(/^scrypt\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword('segreta', stored)).toBe(true);
  });

  it('rejects wrong password', async () => {
    const stored = await hashPassword('segreta');
    expect(await verifyPassword('sbagliata', stored)).toBe(false);
  });

  it("rejects unusable '!' hash", async () => {
    expect(await verifyPassword('!', '!')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$non-valido')).toBe(false);
    expect(await verifyPassword('x', '')).toBe(false);
  });

  it('two hashes of same password differ', async () => {
    expect(await hashPassword('uguale')).not.toBe(await hashPassword('uguale'));
  });
});
