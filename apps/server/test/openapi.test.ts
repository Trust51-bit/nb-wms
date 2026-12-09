import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './helpers.js';

let ctx: TestContext;
let doc: {
  openapi: string;
  paths: Record<string, Record<string, { security?: unknown[]; requestBody?: unknown }>>;
  components: { schemas: Record<string, unknown>; securitySchemes: Record<string, unknown> };
  security: unknown[];
};

beforeAll(async () => {
  ctx = await createTestContext();
  const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
  expect(res.statusCode).toBe(200);
  doc = res.json();
});

afterAll(async () => {
  await ctx.close();
});

const COMMANDS = [
  'move-stock',
  'block-stock',
  'release-stock',
  'adjust-authorized',
  'reverse-movement',
  'reserve',
  'release-reservation',
  'create-location',
  'update-location',
  'generate-locations',
  'import-locations-csv',
];

describe('OpenAPI document', () => {
  it('is OpenAPI 3.1 and served without a token', () => {
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(doc.paths['/api/v1/openapi.json']?.get?.security).toEqual([]);
  });

  it('declares bearer security globally', () => {
    expect(doc.components.securitySchemes.bearer).toEqual({ type: 'http', scheme: 'bearer' });
    expect(doc.security).toEqual([{ bearer: [] }]);
  });

  it('lists every route', () => {
    const paths = Object.keys(doc.paths);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/giacenze',
        '/api/v1/disponibilita',
        '/api/v1/movimenti',
        '/api/v1/ubicazioni',
        '/api/v1/ubicazioni/{id}',
        '/api/v1/riserve',
        '/api/v1/anagrafiche/{tipo}/{id}',
        '/api/v1/openapi.json',
        ...COMMANDS.map((name) => `/api/v1/comandi/${name}`),
      ]),
    );
    for (const name of COMMANDS) {
      expect(doc.paths[`/api/v1/comandi/${name}`]?.post?.requestBody).toBeDefined();
    }
  });

  it('carries the Zod-generated schemas', () => {
    const schemas = doc.components.schemas;
    expect(schemas.MoveStock).toMatchObject({
      type: 'object',
      properties: { id_articolo: { type: 'integer' } },
    });
    expect(schemas.Errore).toBeDefined();
    expect(schemas.Anagrafica_sedi).toBeDefined();
    expect(schemas['Anagrafica_ordini-clienti']).toBeDefined();
  });
});
