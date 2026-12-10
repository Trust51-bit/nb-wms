import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { seedDemo } from '@nbwms/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  browserCommand,
  type DemoIo,
  openBrowser,
  pickPort,
  releaseOnSignals,
  resolveDataDir,
  runDemo,
} from '../src/demo.js';
import { acquireInstanceLock, type InstanceLock } from '../src/instance-lock.js';
import { hashPassword, verifyPassword } from '../src/passwords.js';
import { StartupError } from '../src/startup-errors.js';
import { makeTempDir, removeDir, spawnBin, TEST_TIMEOUT_MS, waitFor } from './bin-helpers.js';

let dir: string;
beforeEach(() => {
  dir = makeTempDir('nbwms-demo-');
});
afterEach(() => {
  try {
    chmodSync(join(dir, 'ro'), 0o700);
  } catch {}
  removeDir(dir);
});

describe('resolveDataDir', () => {
  it('uses <exeDir>/nbwms-dati when writable', () => {
    expect(resolveDataDir(dir)).toBe(join(dir, 'nbwms-dati'));
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'falls back to user data dir when exe dir is read-only',
    () => {
      const ro = join(dir, 'ro');
      mkdirSync(ro);
      chmodSync(ro, 0o500);
      const home = join(dir, 'home');
      const result = resolveDataDir(ro, 'darwin', {}, home);
      expect(result).toBe(join(home, 'Library', 'Application Support', 'NB-WMS'));
    },
  );

  it('translocated path falls back', () => {
    const home = join(dir, 'home');
    const result = resolveDataDir(
      '/private/var/folders/x/AppTranslocation/abc/d',
      'darwin',
      {},
      home,
    );
    expect(result).toBe(join(home, 'Library', 'Application Support', 'NB-WMS'));
  });

  it('uses the platform conventions for the fallback', () => {
    const t = '/x/AppTranslocation/y';
    const appData = join(dir, 'roaming');
    expect(resolveDataDir(t, 'win32', { APPDATA: appData }, 'h')).toBe(join(appData, 'NB-WMS'));
    const xdg = join(dir, 'xdg');
    expect(resolveDataDir(t, 'linux', { XDG_DATA_HOME: xdg }, '/home/u')).toBe(join(xdg, 'nb-wms'));
    const home = join(dir, 'home');
    expect(resolveDataDir(t, 'linux', {}, home)).toBe(join(home, '.local', 'share', 'nb-wms'));
  });
});

describe('openBrowser', () => {
  it('refuses an address that is not a loopback http URL', () => {
    const launched: string[][] = [];
    const said: string[] = [];
    openBrowser(
      'http://x&calc',
      (line) => said.push(line),
      'win32',
      ({ args }) => {
        launched.push(args);
        return { on: () => undefined, unref: () => undefined };
      },
    );
    expect(launched).toEqual([]);
    expect(said.join('\n')).toMatch(/non valido/);
  });
});

describe('browserCommand', () => {
  const url = 'http://127.0.0.1:8420';

  it('passes an empty start title and the literal URL to cmd on Windows', () => {
    const spec = browserCommand(url, 'win32');
    expect(spec.command).toBe('cmd');
    expect(spec.verbatim).toBe(true);
    expect(spec.args).toEqual(['/d', '/s', '/c', `"start "" "${url}""`]);
  });

  it('uses open on macOS and xdg-open elsewhere, without verbatim arguments', () => {
    expect(browserCommand(url, 'darwin')).toEqual({
      command: 'open',
      args: [url],
      verbatim: false,
    });
    expect(browserCommand(url, 'linux')).toEqual({
      command: 'xdg-open',
      args: [url],
      verbatim: false,
    });
  });
});

describe('runDemo start-up failures', () => {
  const UI_DIR = fileURLToPath(new URL('./fixtures/ui', import.meta.url));
  const outputs = () => {
    const out: string[] = [];
    const err: string[] = [];
    const io: DemoIo = {
      env: { NBWMS_DEMO_DIR: dir, NBWMS_UI_DIR: UI_DIR },
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    };
    return { io, out, err };
  };
  const failingSetUrl = (real: InstanceLock): InstanceLock => ({
    release: () => real.release(),
    setUrl: () => {
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    },
  });
  const listening = async (url: string) => {
    try {
      return (await fetch(`${url}/api/v1/openapi.json`)).status === 200;
    } catch {
      return false;
    }
  };

  it('keeps running, holding the lock, when the URL file cannot be written', async () => {
    const { io, out, err } = outputs();
    const signals = new EventEmitter();
    const exits: number[] = [];
    const code = await runDemo({ noBrowser: true, port: 0 }, io, {
      acquireLock: (dataDir) => {
        const real = acquireInstanceLock(dataDir);
        return real === undefined ? undefined : failingSetUrl(real);
      },
      signals,
      exit: (value) => exits.push(value),
    });
    expect(code).toBe(0);
    const url = /in ascolto su (http:\/\/\S+)/.exec(out.join('\n'))?.[1] ?? '';
    try {
      expect(err.join('\n')).toContain('Attenzione');
      expect(await listening(url)).toBe(true);
      // Listening AND locked: a second starter must not get the lock.
      expect(acquireInstanceLock(join(dir, 'nbwms-dati'))).toBeUndefined();
    } finally {
      signals.emit('SIGTERM', 'SIGTERM');
      await waitFor(async () => (exits.length > 0 ? true : undefined), 10_000);
    }
    expect(await listening(url)).toBe(false);
  });

  it('closes the server and frees the lock when a step after listen fails', async () => {
    const { io, out } = outputs();
    let url = '';
    io.stdout = (line) => {
      out.push(line);
      const found = /in ascolto su (http:\/\/\S+)/.exec(line)?.[1];
      if (found !== undefined) {
        url = found;
        throw new Error('stdout closed');
      }
    };
    await expect(
      runDemo({ noBrowser: true, port: 0 }, io, {
        signals: new EventEmitter(),
        exit: () => undefined,
      }),
    ).rejects.toThrow('stdout closed');
    expect(url).not.toBe('');
    expect(await listening(url)).toBe(false);
    const lock = acquireInstanceLock(join(dir, 'nbwms-dati'));
    expect(lock).toBeDefined();
    lock?.release();
  });

  it('explains a data folder whose lock file cannot be opened', async () => {
    const { io } = outputs();
    // A directory where the lock file should be: SQLite cannot open it, and it is not "busy".
    mkdirSync(join(dir, 'nbwms-dati', 'nbwms.lock.sqlite'), { recursive: true });
    const failure = await runDemo({ noBrowser: true, port: 0 }, io, {
      signals: new EventEmitter(),
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StartupError);
    expect((failure as Error).message).toContain('Documenti');
    expect((failure as Error).message).not.toContain('unable to open database file');
  });
});

describe('releaseOnSignals', () => {
  it('releases the lock and exits when a signal arrives before the server runs', () => {
    const fake = new EventEmitter();
    let released = 0;
    const exits: number[] = [];
    releaseOnSignals(
      { release: () => (released += 1), setUrl: () => undefined },
      () => undefined,
      (code) => exits.push(code),
      fake,
    );
    fake.emit('SIGTERM', 'SIGTERM');
    expect(released).toBe(1);
    expect(exits).toEqual([0]);
  });

  it('delegates to the orderly shutdown once it exists', () => {
    const fake = new EventEmitter();
    const reasons: string[] = [];
    releaseOnSignals(
      { release: () => undefined, setUrl: () => undefined },
      () => (reason) => reasons.push(reason),
      () => undefined,
      fake,
    );
    fake.emit('SIGINT', 'SIGINT');
    expect(reasons).toEqual(['SIGINT']);
  });
});

describe('pickPort', () => {
  it('skips a busy port', async () => {
    const busy = createServer();
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve));
    const taken = (busy.address() as { port: number }).port;
    try {
      const picked = await pickPort(taken, 5);
      expect(picked).toBeGreaterThan(taken);
    } finally {
      busy.close();
    }
  });
});

describe('demo database', () => {
  it(
    'demo users log in only on a demo database',
    async () => {
      const handle = openDatabase(':memory:');
      await migrateToLatest(handle.db);
      const app = buildApp({ db: handle.db, config: loadConfig(undefined, {}) });
      const login = () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/sessione',
          headers: { host: '127.0.0.1:8420' },
          payload: { utente: 'admin@demo.nbwms', password: 'demo' },
        });
      try {
        // Same users, marker removed: refused.
        await seedDemo(handle.db, { hashPassword });
        expect((await login()).statusCode).toBe(200);
        await handle.db.deleteFrom('IMPOSTAZIONE').where('chiave', '=', 'demo.attivo').execute();
        expect((await login()).statusCode).toBe(401);
        expect(await verifyPassword('demo', 'x')).toBe(false);
      } finally {
        await app.close();
        await handle.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('nbwms demo command', () => {
  it(
    'demo command end-to-end',
    async () => {
      const uiDir = fileURLToPath(new URL('./fixtures/ui', import.meta.url));
      const proc = spawnBin(['demo', '--no-browser', '--porta', '0'], {
        ...process.env,
        NBWMS_DEMO_DIR: dir,
        NBWMS_UI_DIR: uiDir,
      });
      try {
        const url = await waitFor(
          async () => /in ascolto su (http:\/\/\S+)/.exec(proc.stdout())?.[1],
          40_000,
          () => `stdout:\n${proc.stdout()}\nstderr:\n${proc.stderr()}`,
        );
        expect(proc.stdout()).toContain('nbwms-dati');
        expect(proc.stdout()).toContain('Ctrl+C');
        const page = await fetch(`${url}/`);
        expect(page.status).toBe(200);
        const login = await fetch(`${url}/api/v1/sessione`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ utente: 'admin@demo.nbwms', password: 'demo' }),
        });
        expect(login.status).toBe(200);
        const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
        const dash = await fetch(`${url}/api/v1/cruscotto`, { headers: { cookie } });
        expect(dash.status).toBe(200);
        const body = (await dash.json()) as { dati: { articoli_a_stock: number } };
        expect(body.dati.articoli_a_stock).toBeGreaterThan(0);
        if (process.platform === 'win32') return;
        proc.child.kill('SIGTERM');
        expect(await proc.waitExit()).toBe(0);
      } finally {
        await proc.kill();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
