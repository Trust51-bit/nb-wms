import { describe, expect, it, vi } from 'vitest';
import { makeExit, PAUSE_MESSAGE, pauseBeforeClosing } from '../src/pause.js';

describe('pauseBeforeClosing', () => {
  it('waits for Enter when a person is at the terminal', async () => {
    const say = vi.fn();
    const readEnter = vi.fn(async () => {});
    await pauseBeforeClosing({ interactive: true, say, readEnter });
    expect(say).toHaveBeenCalledWith(PAUSE_MESSAGE);
    expect(readEnter).toHaveBeenCalledOnce();
  });

  it('returns at once when stdin is not a terminal', async () => {
    const say = vi.fn();
    const readEnter = vi.fn(async () => {});
    await pauseBeforeClosing({ interactive: false, say, readEnter });
    expect(say).not.toHaveBeenCalled();
    expect(readEnter).not.toHaveBeenCalled();
  });
});

describe('makeExit', () => {
  const never = (code?: number): never => {
    throw new Error(`exit ${code}`);
  };

  it('exits synchronously when not interactive', () => {
    const io = { interactive: false, say: vi.fn(), readEnter: vi.fn(async () => {}) };
    expect(() => makeExit(io, never)(3)).toThrow('exit 3');
    expect(io.readEnter).not.toHaveBeenCalled();
  });

  it('exits at once on code 0 even when interactive', () => {
    const io = { interactive: true, say: vi.fn(), readEnter: vi.fn(async () => {}) };
    expect(() => makeExit(io, never)(0)).toThrow('exit 0');
    expect(io.readEnter).not.toHaveBeenCalled();
  });

  it('waits for Enter and then exits on an error code when interactive', async () => {
    const realExit = vi.fn() as unknown as (code?: number) => never;
    const io = { interactive: true, say: vi.fn(), readEnter: vi.fn(async () => {}) };
    makeExit(io, realExit)(1);
    expect(realExit).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(realExit).toHaveBeenCalledWith(1));
    expect(io.readEnter).toHaveBeenCalledOnce();
  });
});
