#!/usr/bin/env node
// Launcher for the `nbwms` CLI. Workspace packages export their TypeScript sources and
// Node runs them with type stripping; this hook maps the `.js` specifiers that TypeScript
// requires (NodeNext) to the `.ts` files that exist on disk.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      const relative = specifier.startsWith('./') || specifier.startsWith('../');
      if (error?.code !== 'ERR_MODULE_NOT_FOUND' || !relative || !specifier.endsWith('.js')) {
        throw error;
      }
      return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
    }
  },
});

const { main } = await import('../src/cli.ts');
process.exitCode = await main(process.argv.slice(2));
