import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BUILD_SCRIPT = fileURLToPath(new URL('../scripts/build-sea.mjs', import.meta.url));
const BUNDLE_TIMEOUT_MS = 60_000;

describe('single executable bundle', () => {
  let dir: string;
  let bundle: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'nbwms-sea-test-'));
    bundle = join(dir, 'nbwms-bundle.cjs');
    const built = spawnSync(
      process.execPath,
      [BUILD_SCRIPT, '--bundle-only', '--bundle-out', bundle],
      {
        encoding: 'utf8',
      },
    );
    if (built.status !== 0) throw new Error(`bundle step failed: ${built.stderr}`);
  }, BUNDLE_TIMEOUT_MS);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is one self-contained file', () => {
    expect(statSync(bundle).size).toBeGreaterThan(100_000);
  });

  it('runs demo --help without the type-stripping hooks', () => {
    // A clean environment: no NODE_OPTIONS, and the file lives outside the repository.
    const run = spawnSync(process.execPath, [bundle, '--help'], {
      encoding: 'utf8',
      cwd: dir,
      env: { PATH: process.env.PATH ?? '' },
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('nbwms demo');
    expect(run.stdout).toContain('Uso:');
  });

  it('rejects an unknown option with an Italian message and a non-zero exit code', () => {
    const run = spawnSync(process.execPath, [bundle, '--non-esiste'], {
      encoding: 'utf8',
      cwd: dir,
      env: { PATH: process.env.PATH ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('Opzione sconosciuta');
  });
});
