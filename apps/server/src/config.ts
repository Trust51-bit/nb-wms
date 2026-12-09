import { readFileSync } from 'node:fs';
import { z } from '@nbwms/shared';

// Server configuration: optional JSON file, overridden by NBWMS_* environment variables.
// Secrets (the CRM webhook secret) live here or in the environment, never in the database
// (E-06), and are never echoed in error messages.

export type ServerConfig = {
  host: string;
  port: number;
  allowedOrigins: string[];
  crm: { webhookUrl?: string; webhookSecret?: string; timeoutMs: number };
  reconcileAt: string;
  dbPath: string;
};

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8420;
export const DEFAULT_CRM_TIMEOUT_MS = 10_000;
export const DEFAULT_RECONCILE_AT = '02:30';
export const DEFAULT_DB_PATH = './data/nbwms.sqlite';

const MAX_PORT = 65_535;
const MAX_TIMEOUT_MS = 300_000;
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const configSchema = z.strictObject({
  host: z.string().trim().min(1).default(DEFAULT_HOST),
  port: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_PORT),
  // Browsers send only scheme://host[:port]: a trailing slash or path would never match.
  allowedOrigins: z.array(z.url().transform((url) => new URL(url).origin)).default([]),
  crm: z
    .strictObject({
      webhookUrl: z.url().optional(),
      webhookSecret: z.string().min(1).optional(),
      timeoutMs: z.coerce.number().int().min(1).max(MAX_TIMEOUT_MS).default(DEFAULT_CRM_TIMEOUT_MS),
    })
    .default({ timeoutMs: DEFAULT_CRM_TIMEOUT_MS }),
  reconcileAt: z.string().regex(HH_MM, 'Orario nel formato HH:MM').default(DEFAULT_RECONCILE_AT),
  dbPath: z.string().trim().min(1).default(DEFAULT_DB_PATH),
});

type RawConfig = Record<string, unknown> & { crm?: Record<string, unknown> };
type Env = Readonly<Record<string, string | undefined>>;

/** Loads and validates the configuration; throws ConfigError with an Italian message. */
export function loadConfig(path?: string, env: Env = process.env): ServerConfig {
  const fromFile = path === undefined ? {} : readConfigFile(path);
  const merged = applyEnv(fromFile, env);
  const parsed = configSchema.safeParse(merged);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (issue) => `- ${issue.path.map(String).join('.') || 'configurazione'}: ${issue.message}`,
    );
    throw new ConfigError(`Configurazione non valida:\n${lines.join('\n')}`);
  }
  const { crm, ...rest } = parsed.data;
  return {
    ...rest,
    crm: {
      timeoutMs: crm.timeoutMs,
      ...(crm.webhookUrl === undefined ? {} : { webhookUrl: crm.webhookUrl }),
      ...(crm.webhookSecret === undefined ? {} : { webhookSecret: crm.webhookSecret }),
    },
  };
}

function readConfigFile(path: string): RawConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new ConfigError(`Impossibile leggere il file di configurazione ${path}.`);
  }
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ConfigError(`Il file di configurazione ${path} deve contenere un oggetto JSON.`);
    }
    return value as RawConfig;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`Il file di configurazione ${path} non è un JSON valido.`);
  }
}

/** Environment values win over the file; unset variables leave the file value in place. */
function applyEnv(base: RawConfig, env: Env): RawConfig {
  const top = definedOnly({
    host: env.NBWMS_HOST,
    port: env.NBWMS_PORT,
    allowedOrigins: originsOf(env.NBWMS_ALLOWED_ORIGINS),
    reconcileAt: env.NBWMS_RECONCILE_AT,
    dbPath: env.NBWMS_DB,
  });
  const crm = definedOnly({
    webhookUrl: env.NBWMS_CRM_WEBHOOK_URL,
    webhookSecret: env.NBWMS_CRM_WEBHOOK_SECRET,
    timeoutMs: env.NBWMS_CRM_TIMEOUT_MS,
  });
  const baseCrm = base.crm ?? {};
  const hasCrm = base.crm !== undefined || Object.keys(crm).length > 0;
  return { ...base, ...top, ...(hasCrm ? { crm: { ...baseCrm, ...crm } } : {}) };
}

function originsOf(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
}

function definedOnly(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}
