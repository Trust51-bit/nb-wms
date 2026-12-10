import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';

// Serves the built web interface (same origin as the API). Assets are held in memory: the
// bundle is small and this keeps the single-executable build (embedded assets) identical to the
// development build served from a folder.

export type UiAsset = { body: Buffer; type: string };
export type UiAssets = { get(path: string): UiAsset | undefined };

const INDEX = 'index.html';
const API_SEGMENT = 'api';
const API_PREFIX = 'api/';
const ASSETS_PREFIX = 'assets/';
const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
const CACHE_REVALIDATE = 'no-cache';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

export function mimeTypeOf(path: string): string {
  return MIME_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const relative = prefix === '' ? name : `${prefix}/${name}`;
    return statSync(join(dir, name)).isDirectory()
      ? listFiles(join(dir, name), relative)
      : [relative];
  });
}

/** Loads every file of `dir` (returns undefined when it has no index.html). */
export function loadUiAssetsFromDir(dir: string): UiAssets | undefined {
  let files: string[];
  try {
    files = listFiles(dir);
  } catch {
    return undefined;
  }
  if (!files.includes(INDEX)) return undefined;
  const assets = new Map<string, UiAsset>(
    files.map((file) => [
      file,
      { body: readFileSync(join(dir, ...file.split('/'))), type: mimeTypeOf(file) },
    ]),
  );
  return { get: (path) => assets.get(path) };
}

const SEA_MANIFEST = 'ui-manifest.json';

/** Assets embedded in the single executable (manifest = JSON list of asset names). */
export async function loadUiAssetsFromSea(): Promise<UiAssets | undefined> {
  const sea = await import('node:sea');
  if (!sea.isSea()) return undefined;
  const names = JSON.parse(sea.getAsset(SEA_MANIFEST, 'utf8')) as string[];
  const assets = new Map<string, UiAsset>(
    names.map((name) => [name, { body: Buffer.from(sea.getAsset(name)), type: mimeTypeOf(name) }]),
  );
  return assets.has(INDEX) ? { get: (path) => assets.get(path) } : undefined;
}

/** The decoded request path, or undefined when it is not a safe relative asset path. */
function safeAssetPath(url: string): string | undefined {
  const raw = url.split('?')[0]?.split('#')[0] ?? '';
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes(sep + sep))
    return undefined;
  if (decoded.split('/').some((part) => part === '..' || part === '.')) return undefined;
  return decoded.replace(/^\/+/, '');
}

export function registerStaticUi(app: FastifyInstance, assets: UiAssets): void {
  app.get('/*', (request, reply) => {
    const path = safeAssetPath(request.url);
    if (path === undefined || path === API_SEGMENT || path.startsWith(API_PREFIX)) {
      return reply.callNotFound(); // the API (and anything unsafe) never falls back to index.html
    }
    const asset = assets.get(path === '' ? INDEX : path);
    const fallback =
      asset === undefined && !path.startsWith(ASSETS_PREFIX) ? assets.get(INDEX) : undefined;
    const served = asset ?? fallback;
    if (served === undefined) return reply.callNotFound();
    const hashed = asset !== undefined && path.startsWith(ASSETS_PREFIX);
    return reply
      .header('Cache-Control', hashed ? CACHE_IMMUTABLE : CACHE_REVALIDATE)
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'DENY') // anti-clickjacking: nobody may frame the interface
      .header('Content-Security-Policy', "frame-ancestors 'none'")
      .type(served.type)
      .send(served.body);
  });
}
