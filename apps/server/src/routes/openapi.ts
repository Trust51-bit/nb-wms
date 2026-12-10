import { MASTER_DATA_TYPES, upsertMasterDataSchema, z } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { COMMANDS } from './commands.js';
import { anomaliesQuery, unitsQuery } from './dashboard.js';
import { ordersQuery, searchableQuery, sitesQuery } from './master-data-read.js';
import {
  availabilityQuery,
  locationsQuery,
  movementsQuery,
  reservationsQuery,
  stockQuery,
} from './read.js';

// OpenAPI 3.1 document generated from the same Zod schemas the API validates with
// (design §Obiettivi 5). Served without a token so the CRM developers can read it.

export const OPENAPI_PATH = '/api/v1/openapi.json';
const API_VERSION = '1.0.0';

type JsonSchema = Record<string, unknown>;
type Operation = Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function jsonSchemaOf(schema: z.ZodType): JsonSchema {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema;
  return rest;
}

function queryParameters(schema: z.ZodType): unknown[] {
  const json = jsonSchemaOf(schema);
  const properties = (json.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set((json.required ?? []) as string[]);
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: 'query',
    required: required.has(name),
    schema: property,
  }));
}

const pathParameter = (name: string, schema: JsonSchema) => ({
  name,
  in: 'path',
  required: true,
  schema,
});

const IDEMPOTENCY_HEADER = {
  name: 'Idempotency-Key',
  in: 'header',
  schema: { type: 'string', minLength: 1, maxLength: 200 },
};

const ERROR_RESPONSES = Object.fromEntries(
  [
    ['400', 'Dati non validi (ERRORE_VALIDAZIONE)'],
    ['401', 'Token mancante, scaduto o revocato (NON_AUTENTICATO)'],
    ['403', 'Ambito mancante o Origin non ammessa (NON_AUTORIZZATO)'],
    ['404', 'Risorsa inesistente (NON_TROVATO)'],
    ['409', 'RIFERIMENTO_MANCANTE, CHIAVE_IDEMPOTENZA_RIUSATA o CONFLITTO_VERSIONE'],
    ['422', 'Regola di dominio violata (es. SALDO_INSUFFICIENTE)'],
    ['500', 'Errore interno (ERRORE_INTERNO)'],
  ].map(([status, description]) => [
    status,
    { description, content: { 'application/json': { schema: ref('Errore') } } },
  ]),
);

const okResponse = (dati: JsonSchema = {}) => ({
  '200': {
    description: 'Esito positivo',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['ok', 'dati'],
          properties: { ok: { const: true }, dati },
        },
      },
    },
  },
  ...ERROR_RESPONSES,
});

function readOperation(summary: string, query: z.ZodType): Operation {
  return { summary, parameters: queryParameters(query), responses: okResponse({ type: 'array' }) };
}

function pagedOperation(summary: string, query: z.ZodType): Operation {
  return {
    summary,
    parameters: queryParameters(query),
    responses: okResponse({
      type: 'object',
      required: ['elementi', 'prossimo'],
      properties: {
        elementi: { type: 'array' },
        prossimo: { type: ['string', 'null'], description: 'Cursore per `dopo`; null in fondo' },
      },
    }),
  };
}

const objectOperation = (summary: string, extra: Operation = {}): Operation => ({
  summary,
  responses: okResponse({ type: 'object' }),
  ...extra,
});

/** Reads and token management added for the web interface. */
function interfacePaths(): Record<string, Operation> {
  const idPath = [pathParameter('id', { type: 'integer', exclusiveMinimum: 0 })];
  return {
    '/api/v1/cruscotto': {
      get: objectOperation(
        'Numeri della home; riserve scoperte: le 20 peggiori, con riserve_scoperte_totale; crm_collegato dice se il webhook CRM è configurato',
      ),
    },
    '/api/v1/anagrafiche/sedi': { get: pagedOperation('Elenco sedi', sitesQuery) },
    '/api/v1/anagrafiche/articoli': {
      get: pagedOperation('Elenco articoli (cerca per codice o descrizione)', searchableQuery),
    },
    '/api/v1/anagrafiche/clienti': { get: pagedOperation('Elenco clienti', searchableQuery) },
    '/api/v1/anagrafiche/fornitori': { get: pagedOperation('Elenco fornitori', searchableQuery) },
    '/api/v1/anagrafiche/ordini': { get: pagedOperation('Elenco ordini cliente', ordersQuery) },
    '/api/v1/anagrafiche/ordini/{id}': {
      get: objectOperation('Ordine cliente con le righe', { parameters: idPath }),
    },
    '/api/v1/anomalie': {
      get: pagedOperation(
        'Anomalie, con descrizione del tipo (tipo_descrizione) e nome sede (sede_nome)',
        anomaliesQuery,
      ),
    },
    '/api/v1/unita': {
      get: pagedOperation(
        'Esemplari a seriale di un articolo (id_articolo obbligatorio)',
        unitsQuery,
      ),
    },
    '/api/v1/sistema': {
      get: objectOperation('Stato del sistema (percorso del database solo con wms:admin)'),
    },
    '/api/v1/token': {
      get: objectOperation('Elenco token, senza hash (wms:admin)'),
      post: objectOperation(
        'Crea un token: {nome, ambiti, scade_il?}; il valore si vede una volta (wms:admin)',
      ),
    },
    '/api/v1/token/{id}/revoca': {
      post: objectOperation('Revoca un token (wms:admin)', { parameters: idPath }),
    },
  };
}

function commandPaths(): Record<string, Operation> {
  return Object.fromEntries(
    Object.entries(COMMANDS).map(([kebab, command]) => [
      `/api/v1/comandi/${kebab}`,
      {
        post: {
          operationId: command.name,
          summary: `Comando ${command.name}`,
          parameters: [{ ...IDEMPOTENCY_HEADER, required: true }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: ref(command.name) } },
          },
          responses: okResponse(),
        },
      },
    ]),
  );
}

function masterDataSchemas(): Record<string, JsonSchema> {
  return Object.fromEntries(
    upsertMasterDataSchema.options.map((option) => [
      `Anagrafica_${option.shape.tipo.value}`,
      jsonSchemaOf(option.shape.dati),
    ]),
  );
}

function masterDataPath(): Operation {
  return {
    put: {
      operationId: 'UpsertMasterData',
      summary: 'Inserisce o aggiorna un’anagrafica del CRM con il suo id',
      parameters: [
        pathParameter('tipo', { type: 'string', enum: [...MASTER_DATA_TYPES] }),
        pathParameter('id', { type: 'integer', exclusiveMinimum: 0 }),
        { ...IDEMPOTENCY_HEADER, required: false },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { oneOf: MASTER_DATA_TYPES.map((tipo) => ref(`Anagrafica_${tipo}`)) },
          },
        },
      },
      responses: okResponse({
        type: 'object',
        required: ['creato'],
        properties: { creato: { type: 'boolean' } },
      }),
    },
  };
}

const ERROR_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['ok', 'errore'],
  properties: {
    ok: { const: false },
    errore: {
      type: 'object',
      required: ['codice', 'messaggio'],
      properties: {
        codice: { type: 'string' },
        messaggio: { type: 'string' },
        campi: { type: 'object', additionalProperties: { type: 'string' } },
      },
    },
  },
};

/** Builds the whole document; pure, so it is computed once at startup. */
export function buildOpenApiDocument(): JsonSchema {
  const commandSchemas = Object.fromEntries(
    Object.values(COMMANDS).map((command) => [command.name, jsonSchemaOf(command.schema)]),
  );
  return {
    openapi: '3.1.0',
    info: { title: 'NB WMS API', version: API_VERSION },
    security: [{ bearer: [] }],
    paths: {
      '/api/v1/giacenze': {
        get: readOperation('Giacenze per articolo, sede, ubicazione, stato', stockQuery),
      },
      '/api/v1/disponibilita': {
        get: readOperation('Disponibilità per articolo e sede', availabilityQuery),
      },
      '/api/v1/movimenti': {
        get: readOperation(
          'Movimenti con codici articolo/ubicazioni e nome sede; ordine=asc (predefinito) o desc, dopo_id segue l’ordine scelto',
          movementsQuery,
        ),
      },
      '/api/v1/ubicazioni': {
        get: readOperation(
          'Ubicazioni con nome sede (sede_nome) e numero di articoli in giacenza (articoli_in_giacenza)',
          locationsQuery,
        ),
      },
      '/api/v1/ubicazioni/{id}': {
        get: {
          summary: 'Scheda ubicazione con i saldi',
          parameters: [pathParameter('id', { type: 'integer', exclusiveMinimum: 0 })],
          responses: okResponse({ type: 'object' }),
        },
      },
      '/api/v1/riserve': {
        get: readOperation(
          'Riserve con codice e descrizione articolo, nome sede e codice ordine (ordine_codice, null senza ordine)',
          reservationsQuery,
        ),
      },
      ...interfacePaths(),
      ...commandPaths(),
      '/api/v1/anagrafiche/{tipo}/{id}': masterDataPath(),
      [OPENAPI_PATH]: {
        get: {
          summary: 'Questo documento',
          security: [],
          responses: { '200': { description: 'OpenAPI 3.1' } },
        },
      },
    },
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: { Errore: ERROR_SCHEMA, ...commandSchemas, ...masterDataSchemas() },
    },
  };
}

export function registerOpenApiRoute(app: FastifyInstance): void {
  const document = buildOpenApiDocument();
  app.get(OPENAPI_PATH, async () => document);
}
