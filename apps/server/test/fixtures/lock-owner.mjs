// Test helper: a separate process that tries to take the instance lock of a data folder.
// Usage: node lock-owner.mjs <dataDir> <url|nourl>
// Prints OWNER (and stays alive) or BUSY (and exits 3). With "url" it also serves
// /api/v1/openapi.json and publishes its address, like a real demo instance.
import { createServer } from 'node:http';
import { acquireInstanceLock } from '../../src/instance-lock.ts';

const [dataDir, mode] = process.argv.slice(2);
const lock = acquireInstanceLock(dataDir);
if (lock === undefined) {
  console.log('BUSY');
  process.exit(3);
}
console.log('OWNER');
if (mode === 'url') {
  const server = createServer((_request, response) => response.end('{}'));
  server.listen(0, '127.0.0.1', () => {
    lock.setUrl(`http://127.0.0.1:${server.address().port}`);
    console.log('URL');
  });
}
const stop = () => {
  lock.release();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
setInterval(() => undefined, 1_000);
