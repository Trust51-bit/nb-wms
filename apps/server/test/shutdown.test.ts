import { createServer } from 'node:http';
import { connect } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../src/shutdown.js';

const SHORT_MS = 40;

function harness(stopWork: () => Promise<void>) {
  const exit = vi.fn<(code: number) => void>();
  const forceConnections = vi.fn();
  const log = vi.fn();
  const shutdown = createShutdown({
    stopWork,
    forceConnections,
    exit,
    log,
    timeoutMs: SHORT_MS,
    graceMs: SHORT_MS,
  });
  return { exit, forceConnections, log, shutdown };
}

describe('createShutdown (attack-3 I-8, I-9)', () => {
  it('I-8 exits 0 once the work is stopped, without forcing anything', async () => {
    const { exit, forceConnections, shutdown } = harness(async () => {});
    shutdown('SIGHUP');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    await new Promise((resolve) => setTimeout(resolve, SHORT_MS * 3));
    expect(forceConnections).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('I-9 after the timeout it forces the connections closed and then exits', async () => {
    let release = () => {};
    const { exit, forceConnections, shutdown } = harness(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    shutdown('SIGTERM');
    await vi.waitFor(() => expect(forceConnections).toHaveBeenCalledTimes(1));
    expect(exit).not.toHaveBeenCalled();
    release(); // closing the connections lets the server finish
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  it('I-9 exits with failure when the work is still stuck after the grace period', async () => {
    const { exit, forceConnections, shutdown } = harness(() => new Promise<void>(() => {}));
    shutdown('SIGTERM');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(forceConnections).toHaveBeenCalledTimes(1);
  });

  it('I-9 a second signal during the shutdown forces the exit at once', async () => {
    const { exit, shutdown } = harness(() => new Promise<void>(() => {}));
    shutdown('SIGTERM');
    expect(exit).not.toHaveBeenCalled();
    shutdown('SIGINT');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('keeps the failure code of the first call (database lost)', async () => {
    const { exit, shutdown } = harness(async () => {});
    shutdown('database', 1);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });

  it('I-9 a client that never finishes its request cannot keep the server up', async () => {
    const server = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const hostile = connect(port, '127.0.0.1');
    hostile.on('error', () => {});
    hostile.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 1000\r\n\r\n0123456789');
    await vi.waitFor(() => expect(server.connections).toBeGreaterThan(0)).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    const exit = vi.fn<(code: number) => void>();
    const timed = createShutdown({
      stopWork: () => new Promise<void>((resolve) => server.close(() => resolve())),
      forceConnections: () => server.closeAllConnections(),
      exit,
      log: () => {},
      timeoutMs: SHORT_MS,
      graceMs: 2_000,
    });
    timed('SIGTERM');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0), { timeout: 2_000 });
    hostile.destroy();
  });
});
