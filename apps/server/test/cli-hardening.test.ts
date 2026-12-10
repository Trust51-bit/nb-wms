import { existsSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CliIo, main, runNightlyJobs } from '../src/cli.js';

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-clih-'));
  dbPath = join(dir, 'nbwms.sqlite');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(args: string[], env: Record<string, string> = {}, io: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    env: { NBWMS_DB: dbPath, ...env },
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    ...io,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function createDb() {
  const handle = openDatabase(dbPath);
  await migrateToLatest(handle.db);
  return handle;
}

const TOKEN_ARGS = ['token', 'crea', '--nome', 'crm', '--ambiti', 'wms:read'];

describe('hardening: database location (attack-3 I-3, I-4)', () => {
  it('I-4 a CLI command on a missing database fails with the absolute path and creates nothing', async () => {
    const res = await run(['token', 'elenco']);
    expect(res.code).toBe(1);
    expect(res.err).toContain(resolve(dbPath));
    expect(res.err).toMatch(/non trovato/i);
    expect(res.err).not.toMatch(/Errore imprevisto/);
    expect(existsSync(dbPath)).toBe(false);
  });

  it('I-4 token crea and verifica-saldi do not create a database either', async () => {
    expect((await run(TOKEN_ARGS)).code).toBe(1);
    expect((await run(['verifica-saldi'])).code).toBe(1);
    expect(existsSync(dbPath)).toBe(false);
  });

  it('I-4 the error shows the absolute path even when the configured one is relative', async () => {
    const relative = join('nbwms-test-cartella-inesistente', 'db.sqlite');
    const res = await run(['token', 'elenco'], { NBWMS_DB: relative });
    expect(res.code).toBe(1);
    expect(res.err).toContain(resolve(relative));
    expect(existsSync(resolve(relative))).toBe(false);
  });

  it('I-3 :memory: is refused by the CLI', async () => {
    const res = await run(['token', 'elenco'], { NBWMS_DB: ':memory:' });
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/memoria/);
  });

  it('I-3 :memory: is refused by serve before anything is opened', async () => {
    const res = await run(['serve'], { NBWMS_DB: ':memory:' });
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/memoria/);
    expect(res.out).toBe('');
  });
});

describe('hardening: database open errors in Italian (attack-3 I-5)', () => {
  it('I-5 a text file is "not a database", with the path and no "Errore imprevisto"', async () => {
    writeFileSync(dbPath, 'questo non è un database SQLite, '.repeat(20));
    const res = await run(['token', 'elenco']);
    expect(res.code).toBe(1);
    expect(res.err).toContain(resolve(dbPath));
    expect(res.err).toMatch(/non è un database/);
    expect(res.err).not.toMatch(/Errore imprevisto|file is not a database/);
  });

  it('I-5 a truncated database is reported as damaged', async () => {
    const handle = await createDb();
    await handle.close();
    truncateSync(dbPath, 100);
    const res = await run(['token', 'elenco']);
    expect(res.code).toBe(1);
    expect(res.err).toContain(resolve(dbPath));
    expect(res.err).not.toMatch(/Errore imprevisto/);
    expect(res.err).not.toMatch(/disk image is malformed/);
  });

  it('I-5 a directory in place of the file is reported with the path', async () => {
    mkdirSync(dbPath);
    const res = await run(['token', 'elenco']);
    expect(res.code).toBe(1);
    expect(res.err).toContain(resolve(dbPath));
    expect(res.err).not.toMatch(/Errore imprevisto|unable to open/);
  });

  it('I-5 a database from a newer version is refused without the "Errore imprevisto" label', async () => {
    const handle = await createDb();
    await sql`INSERT INTO kysely_migration (name, timestamp) VALUES ('9999_future', 'x')`.execute(
      handle.db,
    );
    await handle.close();
    const res = await run(['token', 'elenco']);
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/versione più recente/);
    expect(res.err).toContain(resolve(dbPath));
    expect(res.err).not.toMatch(/Errore imprevisto/);
  });

  it('I-5 serve: a database path under a regular file fails with the path, no stack', async () => {
    writeFileSync(join(dir, 'file'), 'x');
    const res = await run(['serve'], { NBWMS_DB: join(dir, 'file', 'x.sqlite') });
    expect(res.code).toBe(1);
    expect(res.err).toContain(join(dir, 'file', 'x.sqlite'));
    expect(res.err).not.toMatch(/Errore imprevisto|EEXIST|ENOTDIR|\n\s+at /);
  });
});

describe('hardening: network errors in Italian (attack-3 I-6)', () => {
  it('I-6 a port already in use names the port and does not say "imprevisto"', async () => {
    const busy = createServer();
    await new Promise<void>((resolveListen) => busy.listen(0, '127.0.0.1', resolveListen));
    const port = (busy.address() as { port: number }).port;
    try {
      const res = await run(['serve'], { NBWMS_PORT: String(port) });
      expect(res.code).toBe(1);
      expect(res.err).toContain(String(port));
      expect(res.err).toMatch(/già in uso/);
      expect(res.err).not.toMatch(/Errore imprevisto|EADDRINUSE/);
      expect(existsSync(dbPath)).toBe(true); // serve is the one command that creates the database
    } finally {
      busy.close();
    }
  });

  it('I-6 an invalid host names the host', async () => {
    const res = await run(['serve'], { NBWMS_HOST: 'non un host' });
    expect(res.code).toBe(1);
    expect(res.err).toContain('non un host');
    expect(res.err).not.toMatch(/Errore imprevisto|ENOTFOUND|getaddrinfo/);
    // The DNS lookup of an invalid name can take several seconds on CI runners (macOS).
  }, 30_000);

  it('M-8 a webhook URL without secret fails before anything listens or is created', async () => {
    const res = await run(['serve'], { NBWMS_CRM_WEBHOOK_URL: 'http://crm.local/hook' });
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/segreto/);
    expect(res.out).toBe('');
    expect(existsSync(dbPath)).toBe(false);
  });
});

describe('hardening: arguments (attack-3 M-1, M-2, M-3)', () => {
  it('M-1 --help and -h print the usage on stdout and exit 0', async () => {
    for (const flag of ['--help', '-h']) {
      const res = await run([flag]);
      expect(res.code).toBe(0);
      expect(res.out).toMatch(/Uso:/);
      expect(res.err).toBe('');
    }
  });

  it('M-1 parseArgs errors are in Italian', async () => {
    const unknown = await run(['serve', '--vola']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toMatch(/Opzione sconosciuta: --vola/);
    expect(unknown.err).not.toMatch(/Unknown option/);
    const missing = await run(['token', 'crea', '--nome', 'x', '--ambiti']);
    expect(missing.code).toBe(2);
    expect(missing.err).toMatch(/--ambiti/);
    expect(missing.err).not.toMatch(/argument missing/);
    const negative = await run(['token', 'revoca', '-1']);
    expect(negative.code).toBe(2);
    expect(negative.err).not.toMatch(/Unknown option/);
  });

  it('M-2 a repeated flag is rejected, not "last one wins"', async () => {
    await createDb().then((handle) => handle.close());
    const res = await run([...TOKEN_ARGS, '--nome', 'altro']);
    expect(res.code).toBe(2);
    expect(res.err).toMatch(/--nome.*più di una volta/);
    const config = await run(['token', 'elenco', '--config', 'a.json', '--config', 'b.json']);
    expect(config.code).toBe(2);
  });

  it('M-2 extra positional arguments are rejected', async () => {
    await createDb().then((handle) => handle.close());
    for (const args of [
      ['token', 'elenco', 'extra'],
      ['verifica-saldi', 'extra'],
      ['serve', 'extra'],
      [...TOKEN_ARGS, 'extra'],
      ['token', 'revoca', '1', '2'],
    ]) {
      const res = await run(args);
      expect(res.code, args.join(' ')).toBe(2);
      expect(res.err).toMatch(/Argomenti inattesi/);
    }
  });

  it('M-3 token revoca accepts only canonical positive integer ids', async () => {
    await createDb().then((handle) => handle.close());
    for (const id of [
      '1e2',
      '0x10',
      '007',
      ' 2 ',
      '+3',
      '0',
      '-1',
      '1.5',
      '99999999999999999999',
    ]) {
      const res = await run(['token', 'revoca', id]);
      expect(res.code, id).toBe(2);
      expect(res.err).toMatch(/id/);
    }
  });

  it('an unknown command is reported before a broken config file', async () => {
    const res = await run(['vola', '--config', join(dir, 'manca.json')]);
    expect(res.code).toBe(2);
    expect(res.err).toMatch(/Comando sconosciuto/);
  });

  it('M-4 duplicate scopes are listed once', async () => {
    await createDb().then((handle) => handle.close());
    const res = await run(['token', 'crea', '--nome', 'dup', '--ambiti', 'wms:read,wms:read']);
    expect(res.code).toBe(0);
    expect(res.out).toContain('ambiti: wms:read)');
  });
});

describe('hardening: closed output (attack-3 I-1)', () => {
  it('I-1 token crea revokes the token when it cannot be shown', async () => {
    await createDb().then((handle) => handle.close());
    const res = await run(
      TOKEN_ARGS,
      {},
      {
        stdoutConfirmed: () => Promise.reject(new Error('write EPIPE')),
      },
    );
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/revocato/);
    expect(res.err).not.toMatch(/EPIPE|\n\s+at /);
    const list = await run(['token', 'elenco']);
    expect(list.out).toMatch(/revocato il/);
    expect(list.out).not.toMatch(/attivo/);
  });

  it('I-1 other commands exit with failure when stdout broke while they ran', async () => {
    await createDb().then((handle) => handle.close());
    const res = await run(['token', 'elenco'], {}, { outputFailed: () => true });
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/output/i);
  });
});

describe('nightly jobs: sessions', () => {
  it('runs the session purge even when the other jobs fail, and reports its own failure', async () => {
    const err: string[] = [];
    const io = { stdout: () => {}, stderr: (m: string) => err.push(m) } as unknown as CliIo;
    let purged = 0;
    await runNightlyJobs({} as never, io, {
      verify: async () => {
        throw new Error('saldi rotti');
      },
      purge: async () => {
        throw new Error('pulizia rotta');
      },
      purgeSessions: async () => {
        purged += 1;
        throw new Error('sessioni rotte');
      },
    });
    expect(purged).toBe(1);
    expect(err.join('\n')).toContain('sessioni rotte');
  });
});

describe('nightly jobs', () => {
  const db = {} as never;
  const makeIo = () => {
    const err: string[] = [];
    return {
      err,
      io: { stdout: () => {}, stderr: (m: string) => err.push(m) } as unknown as CliIo,
    };
  };

  it('purge still runs when the balance check fails, and the failure is reported', async () => {
    const { io, err } = makeIo();
    let purged = 0;
    await runNightlyJobs(db, io, {
      verify: async () => {
        throw new Error('saldi rotti');
      },
      purge: async () => {
        purged += 1;
        return 0;
      },
    });
    expect(purged).toBe(1);
    expect(err.join('\n')).toContain('saldi rotti');
  });

  it('balance check still runs when the purge fails, and the failure is reported', async () => {
    const { io, err } = makeIo();
    let verified = 0;
    await runNightlyJobs(db, io, {
      verify: async () => {
        verified += 1;
        return 0;
      },
      purge: async () => {
        throw new Error('pulizia rotta');
      },
    });
    expect(verified).toBe(1);
    expect(err.join('\n')).toContain('pulizia rotta');
  });
});
