import { request as httpRequest } from 'node:http';
import { fileURLToPath } from 'node:url';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { loadUiAssetsFromDir } from '../src/static-ui.js';

const UI_DIR = fileURLToPath(new URL('./fixtures/ui', import.meta.url));
let app: FastifyInstance;
let close: () => Promise<void>;

beforeEach(async () => {
  const handle = openDatabase(':memory:');
  await migrateToLatest(handle.db);
  const uiAssets = loadUiAssetsFromDir(UI_DIR);
  app = buildApp({
    db: handle.db,
    config: loadConfig(undefined, {}),
    ...(uiAssets ? { uiAssets } : {}),
  });
  await app.ready();
  close = async () => {
    await app.close();
    await handle.close();
  };
});
afterEach(async () => close());

function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (response) => {
      let body = '';
      response.on('data', (chunk) => {
        body += String(chunk);
      });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on('error', reject);
    request.end();
  });
}

const get = (url: string) =>
  app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:8420' } });

describe('static UI', () => {
  it('serves index for / and SPA routes with no-cache', async () => {
    for (const url of ['/', '/giacenze', '/#/x', '/anagrafiche/articoli']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.body).toContain('radice');
    }
  });

  it('forbids framing the interface', async () => {
    for (const url of ['/', '/giacenze']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['content-security-policy']).toBe("frame-ancestors 'none'");
    }
  });

  it('serves hashed assets as immutable', async () => {
    const res = await get('/assets/app-abc123.js');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.headers['cache-control']).toMatch(/immutable/);
  });

  it('404 on traversal attempts and missing assets', async () => {
    // Raw requests: an HTTP client library would normalise `..` away before it is sent.
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const port = Number(new URL(address).port);
    for (const url of [
      '/../package.json',
      '/%2e%2e/package.json',
      '/assets/x%00',
      '/assets/..%5cx',
      '/assets/nope.js',
    ]) {
      const res = await rawGet(port, url);
      expect(res.status, url).toBe(404);
      expect(res.body).not.toContain('radice');
    }
  });

  it('api 404 stays JSON with a query string or an encoded prefix', async () => {
    for (const url of ['/api', '/api?x=1', '/api/', '/api/v1/x?y=2', '/%61pi/v1/x']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.headers['content-type'], url).toMatch(/json/);
    }
  });

  it('api 404 stays a JSON envelope', async () => {
    const res = await get('/api/v1/inesistente');
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.json().ok).toBe(false);
  });

  it('loadUiAssetsFromDir returns undefined without index.html', () => {
    expect(loadUiAssetsFromDir(`${UI_DIR}/assets`)).toBeUndefined();
  });
});
