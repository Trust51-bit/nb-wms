import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const LAUNCHER = fileURLToPath(new URL('../bin/nbwms.mjs', import.meta.url));

// The other CLI tests import the sources through Vitest, which compiles any TypeScript.
// The real launcher runs them with Node type stripping: syntax that is not erasable
// (parameter properties, enums, namespaces) crashes it before any command runs.
describe('nbwms launcher (real Node process)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nbwms-launcher-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('loads every server module and runs a command', async () => {
    const { stdout } = await run(process.execPath, [LAUNCHER, 'verifica-saldi'], {
      env: { ...process.env, NBWMS_DB: join(dir, 'nbwms.sqlite') },
    });
    expect(stdout).toContain('nessuna divergenza');
  }, 30_000);
});
