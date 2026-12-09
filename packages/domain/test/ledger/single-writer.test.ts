import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const LEDGER_DIR = ['packages', 'domain', 'src', 'ledger'].join('/');
const LEDGER_TABLES = '(?:SALDO_STOCK|MOVIMENTO_STOCK)';
const WRITE_PATTERNS = [
  new RegExp(`(?:insertInto|updateTable|deleteFrom)\\(\\s*['"\`]${LEDGER_TABLES}['"\`]`),
  new RegExp(
    `\\b(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|REPLACE\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+${LEDGER_TABLES}\\b`,
    'i',
  ),
];

/** Lists every .ts file under `<group>/<package>/src`. */
function sourceFiles(group: 'packages' | 'apps'): string[] {
  const groupDir = join(ROOT, group);
  return readdirSync(groupDir).flatMap((name) => {
    const srcDir = join(groupDir, name, 'src');
    if (!existsSync(srcDir)) return [];
    return readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => join(srcDir, file));
  });
}

function writesLedgerTables(file: string): boolean {
  const text = readFileSync(file, 'utf8');
  return WRITE_PATTERNS.some((pattern) => pattern.test(text));
}

function toPosix(file: string): string {
  return relative(ROOT, file).split(sep).join('/');
}

describe('single writer', () => {
  const writers = [...sourceFiles('packages'), ...sourceFiles('apps')]
    .filter(writesLedgerTables)
    .map(toPosix);

  it('R-20 only the ledger writes SALDO_STOCK and MOVIMENTO_STOCK', () => {
    expect(writers.filter((file) => !file.startsWith(`${LEDGER_DIR}/`))).toEqual([]);
  });

  it('the scan recognises the ledger itself as a writer', () => {
    expect(writers).toContain(`${LEDGER_DIR}/write.ts`);
  });
});
