import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { seedDemo } from '@nbwms/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  acquireInstanceLock,
  openBrowser,
  pickPort,
  releaseOnSignals,
  resolveDataDir,
} from '../src/demo.js';
import { hashPassword, verifyPassword } from '../src/passwords.js';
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

const alive = async () => true;
const LOCK = () => join(dir, 'nbwms.lock');

describe('acquireInstanceLock', () => {
  it('second demo instance reuses the running one', async () => {
    const first = await acquireInstanceLock(dir, alive);
    if (!('release' in first)) throw new Error('expected the lock');
    first.setUrl('http://127.0.0.1:8420');
    const second = await acquireInstanceLock(dir, alive);
    expect(second).toEqual({ runningUrl: 'http://127.0.0.1:8420' });
    first.release();
    const third = await acquireInstanceLock(dir, alive);
    expect('release' in third).toBe(true);
    if ('release' in third) third.release();
  });

  it('replaces a stale lock whose pid is not alive', async () => {
    writeFileSync(LOCK(), JSON.stringify({ pid: 2 ** 30, url: 'http://127.0.0.1:1' }));
    const lock = await acquireInstanceLock(dir, alive);
    expect('release' in lock).toBe(true);
    if ('release' in lock) lock.release();
  });

  it('replaces a lock with a reused (live) pid but a dead URL', async () => {
    writeFileSync(LOCK(), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:1' }));
    const lock = await acquireInstanceLock(dir); // default probe: nothing listens on port 1
    expect('release' in lock).toBe(true);
    if ('release' in lock) lock.release();
  });

  it(
    'exactly one of many concurrent starters owns the lock',
    async () => {
      // The owner publishes its URL at once, as the real server does after it starts listening.
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          acquireInstanceLock(dir, alive).then((result) => {
            if ('setUrl' in result) result.setUrl('http://127.0.0.1:9');
            return result;
          }),
        ),
      );
      const owners = results.filter((r) => 'release' in r);
      expect(owners).toHaveLength(1);
      const owner = owners[0];
      if (owner !== undefined && 'release' in owner) owner.release();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a lock that is being written (unparsable, young) is not stale',
    async () => {
      writeFileSync(LOCK(), '{"pid":');
      const pending = acquireInstanceLock(dir, alive);
      await new Promise((r) => setTimeout(r, 300));
      writeFileSync(LOCK(), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:8420' }));
      expect(await pending).toEqual({ runningUrl: 'http://127.0.0.1:8420' });
    },
    TEST_TIMEOUT_MS,
  );

  it('an unparsable old lock is stale', async () => {
    writeFileSync(LOCK(), 'garbage');
    const old = new Date(Date.now() - 60_000);
    utimesSync(LOCK(), old, old);
    const lock = await acquireInstanceLock(dir, alive);
    expect('release' in lock).toBe(true);
    if ('release' in lock) lock.release();
  });

  it('a lock whose URL is not a loopback http URL is corrupt, never trusted', async () => {
    writeFileSync(LOCK(), JSON.stringify({ pid: process.pid, url: 'http://x&calc' }));
    const old = new Date(Date.now() - 60_000);
    utimesSync(LOCK(), old, old);
    const lock = await acquireInstanceLock(dir, alive);
    expect('release' in lock).toBe(true);
    if ('release' in lock) lock.release();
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
      (_cmd, args) => {
        launched.push(args);
        return { on: () => undefined, unref: () => undefined };
      },
    );
    expect(launched).toEqual([]);
    expect(said.join('\n')).toMatch(/non valido/);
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
