import { closeSync, openSync, readSync } from 'node:fs';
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
const DIGITS = /^\d{1,9}$/;
const MAX_CONFIG_FILE_BYTES = 64 * 1024;
const UTF8_BOM = '\uFEFF';
const HTTP_PROTOCOL = /^https?$/;
const PORT_MESSAGE = `Deve essere un numero intero tra 1 e ${MAX_PORT}`;
const MILLISECONDS_MESSAGE = 'Deve essere un numero intero di millisecondi';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const httpUrl = () =>
  z.url({ protocol: HTTP_PROTOCOL, message: 'Indirizzo http o https richiesto' });

const dbPath = z
  .string()
  .trim()
  .min(1)
  .refine((path) => path.toLowerCase() !== ':memory:', {
    message: 'Un database in memoria perderebbe tutti i dati allo spegnimento: indica un file',
  })
  .refine((path) => !/^file:/i.test(path), {
    message: 'Indica un percorso di file, non un indirizzo file:',
  });

const configSchema = z.strictObject({
  host: z.string().trim().min(1).default(DEFAULT_HOST),
  port: z
    .number({ error: PORT_MESSAGE })
    .int(PORT_MESSAGE)
    .min(1, PORT_MESSAGE)
    .max(MAX_PORT, PORT_MESSAGE)
    .default(DEFAULT_PORT),
  // Browsers send only scheme://host[:port]: a trailing slash or path would never match.
  allowedOrigins: z.array(httpUrl().transform((url) => new URL(url).origin)).default([]),
  crm: z
    .strictObject({
      webhookUrl: httpUrl().optional(),
      webhookSecret: z.string().min(1).optional(),
      timeoutMs: z
        .number({ error: MILLISECONDS_MESSAGE })
        .int(MILLISECONDS_MESSAGE)
        .min(1)
        .max(MAX_TIMEOUT_MS)
        .default(DEFAULT_CRM_TIMEOUT_MS),
    })
    .default({ timeoutMs: DEFAULT_CRM_TIMEOUT_MS }),
  reconcileAt: z.string().regex(HH_MM, 'Orario nel formato HH:MM').default(DEFAULT_RECONCILE_AT),
  dbPath: dbPath.default(DEFAULT_DB_PATH),
});

type RawConfig = Record<string, unknown>;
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
  const text = readLimitedText(path);
  try {
    const value: unknown = JSON.parse(text.startsWith(UTF8_BOM) ? text.slice(1) : text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ConfigError(`Il file di configurazione ${path} deve contenere un oggetto JSON.`);
    }
    return value as RawConfig;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`Il file di configurazione ${path} non è un JSON valido.`);
  }
}

/** Reads at most the size limit (+1 byte to detect excess): /dev/zero must not eat the memory. */
function readLimitedText(path: string): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const buffer = Buffer.alloc(MAX_CONFIG_FILE_BYTES + 1);
    const length = readSync(fd, buffer, 0, buffer.length, null);
    if (length > MAX_CONFIG_FILE_BYTES) {
      throw new ConfigError(
        `Il file di configurazione ${path} è troppo grande (massimo ${MAX_CONFIG_FILE_BYTES / 1024} KB).`,
      );
    }
    return buffer.toString('utf8', 0, length);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`Impossibile leggere il file di configurazione ${path}.`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Environment values win over the file; unset variables leave the file value in place. */
function applyEnv(base: RawConfig, env: Env): RawConfig {
  const top = definedOnly({
    host: env.NBWMS_HOST,
    port: integerOf(env.NBWMS_PORT),
    allowedOrigins: originsOf(env.NBWMS_ALLOWED_ORIGINS),
    reconcileAt: env.NBWMS_RECONCILE_AT,
    dbPath: env.NBWMS_DB,
  });
  const crm = definedOnly({
    webhookUrl: env.NBWMS_CRM_WEBHOOK_URL,
    webhookSecret: env.NBWMS_CRM_WEBHOOK_SECRET,
    timeoutMs: integerOf(env.NBWMS_CRM_TIMEOUT_MS),
  });
  const baseCrm = base.crm;
  // A crm that is not an object (null, array...) is left as it is: the schema reports it.
  if (baseCrm !== undefined && !isPlainObject(baseCrm)) return { ...base, ...top };
  const hasCrm = baseCrm !== undefined || Object.keys(crm).length > 0;
  return { ...base, ...top, ...(hasCrm ? { crm: { ...baseCrm, ...crm } } : {}) };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Plain decimal digits become a number; anything else stays a string and fails validation. */
function integerOf(value: string | undefined): number | string | undefined {
  if (value === undefined) return undefined;
  return DIGITS.test(value) ? Number(value) : value;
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
