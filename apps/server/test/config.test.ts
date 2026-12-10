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

  describe('hardening: strict config (attack-3 I-7, I-3, M-6, M-11)', () => {
    const fromFile = (content: unknown, env = {}) => {
      const file = join(dir, 'strict.json');
      writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
      return loadConfig(file, env);
    };

    it('I-7 rejects a webhook URL that is not http or https', () => {
      for (const url of ['ftp://127.0.0.1/x', 'file:///etc/passwd', 'javascript:alert(1)']) {
        expect(() => loadConfig(undefined, { NBWMS_CRM_WEBHOOK_URL: url })).toThrow(
          /crm\.webhookUrl/,
        );
      }
      const ok = loadConfig(undefined, { NBWMS_CRM_WEBHOOK_URL: 'https://crm.example.it/hook' });
      expect(ok.crm.webhookUrl).toBe('https://crm.example.it/hook');
    });

    it('I-7 rejects allowed origins that are not http or https', () => {
      expect(() => loadConfig(undefined, { NBWMS_ALLOWED_ORIGINS: 'ftp://x' })).toThrow(
        /allowedOrigins/,
      );
      expect(() => fromFile({ allowedOrigins: ['file:///tmp'] })).toThrow(/allowedOrigins/);
    });

    it('I-7 the port must be an integer from 1 to 65535: no booleans, strings or arrays in JSON', () => {
      for (const port of [true, false, [8421], '8421', 0, 65536, 8420.5, null]) {
        expect(() => fromFile({ port }), JSON.stringify(port)).toThrow(/port/);
      }
      expect(fromFile({ port: 65535 }).port).toBe(65535);
    });

    it('M-11 NBWMS_PORT and NBWMS_CRM_TIMEOUT_MS accept plain digits only', () => {
      for (const port of ['', ' 8421', '1e3', '0x50', '80.5', '-1', 'abc']) {
        expect(() => loadConfig(undefined, { NBWMS_PORT: port }), port).toThrow(/port/);
      }
      expect(() => loadConfig(undefined, { NBWMS_CRM_TIMEOUT_MS: '1e3' })).toThrow(/timeoutMs/);
      expect(loadConfig(undefined, { NBWMS_PORT: '9100' }).port).toBe(9100);
    });

    it('I-7 timeoutMs from JSON must be a number, not a boolean', () => {
      expect(() => fromFile({ crm: { timeoutMs: true } })).toThrow(/timeoutMs/);
    });

    it('I-7 rejects crm: null and other wrong types, even with CRM variables set', () => {
      for (const crm of [null, [], 'x', 5]) {
        expect(() => fromFile({ crm }), JSON.stringify(crm)).toThrow(/crm/);
        expect(
          () => fromFile({ crm }, { NBWMS_CRM_WEBHOOK_URL: 'http://crm.local/h' }),
          JSON.stringify(crm),
        ).toThrow(/crm/);
      }
    });

    it('I-7 rejects unknown keys with an Italian message', () => {
      expect(() => fromFile({ porta: 1 })).toThrow(/Chiave non riconosciuta: "porta"/);
      expect(() => fromFile({ crm: { bogus: 1 } })).toThrow(/Chiave non riconosciuta/);
    });

    it('M-6 accepts a config file that starts with a UTF-8 BOM', () => {
      expect(fromFile('\uFEFF{"port": 9001}').port).toBe(9001);
    });

    it('M-6 refuses a config file larger than the limit instead of reading it all', () => {
      expect(() => fromFile(`{"host": "${'a'.repeat(200_000)}"}`)).toThrow(/troppo grande/);
    });

    it('I-3 refuses :memory: and file: URIs as the database path', () => {
      expect(() => loadConfig(undefined, { NBWMS_DB: ':memory:' })).toThrow(/dbPath.*memoria/s);
      expect(() => loadConfig(undefined, { NBWMS_DB: 'file:x.sqlite?mode=ro' })).toThrow(/dbPath/);
      expect(() => fromFile({ dbPath: ':memory:' })).toThrow(/dbPath/);
    });
  });
});
