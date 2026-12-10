// Builds the NB WMS single executable (Node SEA):
//   1. esbuild bundles src/entry.ts and every workspace package into one CommonJS file
//      (no type-stripping hooks, no node_modules at run time);
//   2. every file of apps/web/dist becomes a SEA asset, plus a manifest listing their names;
//   3. `node --build-sea` injects the blob into a Node binary;
//   4. on macOS the result is signed ad hoc (an unsigned Mach-O does not run on Apple Silicon).
//
// Usage: node scripts/build-sea.mjs [--output file] [--node path-to-node-binary]
//                                   [--bundle-only --bundle-out file]
// `--node` builds for another platform from the binary of that platform (same Node version).
// No code cache and no snapshot are used, so the blob does not depend on the build platform.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const DESKTOP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIST = resolve(DESKTOP_DIR, '..', 'web', 'dist');
const DIST = join(DESKTOP_DIR, 'dist');
const MANIFEST_NAME = 'ui-manifest.json'; // read by loadUiAssetsFromSea in apps/server

/** esbuild leaves `import.meta` empty in CommonJS; the one use (a dev-only path) gets a stand-in. */
const IMPORT_META_BANNER =
  "const __importMetaUrl = require('node:url').pathToFileURL(process.execPath).href;";

export async function bundle(outFile) {
  await build({
    entryPoints: [join(DESKTOP_DIR, 'src', 'entry.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node26',
    external: ['node:*'],
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: IMPORT_META_BANNER },
    legalComments: 'none',
    logLevel: 'warning',
  });
}

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

/** Maps every file of the built web interface to its asset name (forward slashes). */
export function collectUiAssets(webDist) {
  const files = listFiles(webDist);
  const names = files.map((file) => relative(webDist, file).split(sep).join('/'));
  if (!names.includes('index.html')) {
    throw new Error(
      `Interfaccia web non costruita (manca ${join(webDist, 'index.html')}): esegui "npm -w @nbwms/web run build".`,
    );
  }
  return Object.fromEntries(names.map((name, i) => [name, files[i]]));
}

function codesignAdHoc(file) {
  const result = spawnSync('codesign', ['--sign', '-', '--force', file], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`codesign non riuscito per ${file}`);
}

export async function buildSea({ output, nodeBinary }) {
  mkdirSync(DIST, { recursive: true });
  const bundleFile = join(DIST, 'nbwms-bundle.cjs');
  await bundle(bundleFile);

  const assets = collectUiAssets(WEB_DIST);
  const manifestFile = join(DIST, MANIFEST_NAME);
  writeFileSync(manifestFile, JSON.stringify(Object.keys(assets)));

  const targetIsWindows =
    (output ?? '').endsWith('.exe') || (!nodeBinary && process.platform === 'win32');
  const outFile = resolve(output ?? join(DIST, targetIsWindows ? 'NB-WMS.exe' : 'NB-WMS'));
  const config = {
    main: bundleFile,
    mainFormat: 'commonjs',
    output: outFile,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshot: false,
    assets: { ...assets, [MANIFEST_NAME]: manifestFile },
    ...(nodeBinary === undefined ? {} : { executable: resolve(nodeBinary) }),
  };
  const configFile = join(DIST, 'sea-config.json');
  writeFileSync(configFile, JSON.stringify(config, null, 2));

  const built = spawnSync(process.execPath, ['--build-sea', configFile], { stdio: 'inherit' });
  if (built.status !== 0) throw new Error('node --build-sea non riuscito');
  if (process.platform === 'darwin' && !targetIsWindows) codesignAdHoc(outFile);
  return outFile;
}

async function cli() {
  const { values } = parseArgs({
    options: {
      output: { type: 'string' },
      node: { type: 'string' },
      'bundle-only': { type: 'boolean' },
      'bundle-out': { type: 'string' },
    },
  });
  if (values['bundle-only']) {
    if (values['bundle-out'] === undefined) throw new Error('--bundle-only richiede --bundle-out');
    await bundle(resolve(values['bundle-out']));
    return;
  }
  const file = await buildSea({ output: values.output, nodeBinary: values.node });
  console.log(`Eseguibile creato: ${file}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
