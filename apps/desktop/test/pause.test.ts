import { describe, expect, it, vi } from 'vitest';
import { PAUSE_MESSAGE, pauseBeforeClosing } from '../src/pause.js';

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
