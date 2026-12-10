import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-server-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('startServer', () => {
  it('migrates the database, listens and closes', async () => {
    const config = { ...loadConfig(undefined, { NBWMS_DB: join(dir, 'db.sqlite') }), port: 0 };
    const server = await startServer(config, { logger: false });
    try {
      const res = await fetch(`${server.address}/api/v1/openapi.json`);
      expect(res.status).toBe(200);
      const unauthenticated = await fetch(`${server.address}/api/v1/giacenze`);
      expect(unauthenticated.status).toBe(401);
    } finally {
      await server.close();
    }
  });
});
