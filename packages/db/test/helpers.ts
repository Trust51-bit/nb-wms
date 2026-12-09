import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Creates a fresh temp directory whose name contains spaces and accented letters. */
export function tempDirWithAwkwardName(): string {
  const base = mkdtempSync(join(tmpdir(), 'nbwms-'));
  return join(base, 'NB WMS', 'Società àè');
}
