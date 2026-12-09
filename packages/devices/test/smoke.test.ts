import { describe, expect, it } from 'vitest';
import { PACKAGE } from '../src/index.js';

describe('smoke', () => {
  it('exposes its package name', () => {
    expect(PACKAGE).toBe('@nbwms/devices');
  });
});
