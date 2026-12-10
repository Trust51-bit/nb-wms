import { rmSync } from 'node:fs';

/** Removes the temporary demo data directory created by playwright.config.ts. */
export default function globalTeardown(): void {
  const dir = process.env.NBWMS_E2E_DIR;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
}
