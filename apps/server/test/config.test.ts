import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-config-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('loadConfig', () => {
  it('uses the defaults with no file and no env', () => {
    expect(loadConfig(undefined, {})).toEqual({
      host: '127.0.0.1',
      port: 8420,
      allowedOrigins: [],
      crm: { timeoutMs: 10000 },
      reconcileAt: '02:30',
      dbPath: './data/nbwms.sqlite',
    });
  });

  it('reads the JSON file and lets NBWMS_* override it', () => {
    const file = join(dir, 'config.json');
    writeFileSync(
      file,
      JSON.stringify({
        host: '0.0.0.0',
        port: 9000,
        allowedOrigins: ['http://a.local'],
        crm: { webhookUrl: 'http://crm.local/hook', timeoutMs: 5000 },
      }),
    );
    const config = loadConfig(file, {
      NBWMS_PORT: '9100',
      NBWMS_ALLOWED_ORIGINS: 'http://b.local, http://c.local',
      NBWMS_CRM_WEBHOOK_SECRET: 'segreto-condiviso',
      NBWMS_RECONCILE_AT: '03:15',
      NBWMS_DB: '/tmp/x.sqlite',
    });
    expect(config).toEqual({
      host: '0.0.0.0',
      port: 9100,
      allowedOrigins: ['http://b.local', 'http://c.local'],
      crm: {
        webhookUrl: 'http://crm.local/hook',
        webhookSecret: 'segreto-condiviso',
        timeoutMs: 5000,
      },
      reconcileAt: '03:15',
      dbPath: '/tmp/x.sqlite',
    });
  });

  it('normalizes allowedOrigins to their origin (no trailing slash or path)', () => {
    const config = loadConfig(undefined, {
      NBWMS_ALLOWED_ORIGINS: 'http://localhost:5173/, https://wms.example.it/app',
    });
    expect(config.allowedOrigins).toEqual(['http://localhost:5173', 'https://wms.example.it']);
  });

  it('invalid values → ConfigError in Italian without printing secrets', () => {
    const attempt = () =>
      loadConfig(undefined, {
        NBWMS_PORT: 'novanta',
        NBWMS_RECONCILE_AT: '25:00',
        NBWMS_CRM_WEBHOOK_URL: 'non-un-url',
        NBWMS_CRM_WEBHOOK_SECRET: 'super-segreto',
      });
    expect(attempt).toThrow(ConfigError);
    try {
      attempt();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toMatch(/Configurazione non valida/);
      expect(message).toContain('port');
      expect(message).toContain('reconcileAt');
      expect(message).not.toContain('super-segreto');
    }
  });

  it('a missing or broken file → ConfigError', () => {
    expect(() => loadConfig(join(dir, 'manca.json'), {})).toThrow(ConfigError);
    const broken = join(dir, 'rotto.json');
    writeFileSync(broken, '{ non json');
    expect(() => loadConfig(broken, {})).toThrow(/rotto\.json/);
  });
});
