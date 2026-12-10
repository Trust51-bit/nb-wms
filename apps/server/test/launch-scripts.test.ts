import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeDir } from './bin-helpers.js';

// The Mac double-click launcher lives in scripts/ next to avvia.sh: it must reach avvia.sh and,
// through it, the repository root, wherever the folder is (here: a path with a space).

const SCRIPTS = fileURLToPath(new URL('../../../scripts', import.meta.url));

let dir: string;
let repo: string;
beforeEach(() => {
  dir = makeTempDir('nbwms-launch-');
  repo = join(dir, 'copia con spazio');
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(join(repo, 'node_modules'));
  mkdirSync(join(repo, 'apps', 'web', 'dist'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'server', 'bin'), { recursive: true });
  writeFileSync(join(repo, 'apps', 'web', 'dist', 'index.html'), '');
  writeFileSync(
    join(repo, 'apps', 'server', 'bin', 'nbwms.mjs'),
    "console.log('ARRIVATO', process.cwd(), process.argv.slice(2).join(' '));\n",
  );
  for (const name of ['avvia.sh', 'avvia.command']) {
    copyFileSync(join(SCRIPTS, name), join(repo, 'scripts', name));
  }
});
afterEach(() => removeDir(dir));

describe.skipIf(process.platform === 'win32')('launch scripts', () => {
  it.each(['avvia.command', 'avvia.sh'])(
    '%s reaches the server entry point from the repo root',
    (name) => {
      const result = spawnSync('bash', [join(repo, 'scripts', name), '--porta', '9000'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      expect(result.stderr).toBe('');
      expect(result.stdout).toContain('copia con spazio demo --porta 9000');
      expect(result.status).toBe(0);
    },
  );
});
