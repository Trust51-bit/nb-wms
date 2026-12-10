import { type DB, migrateToLatest, openDatabase } from '@nbwms/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { buildApp } from './app.js';
import type { ServerConfig } from './config.js';
import { type DatabaseWatch, watchDatabaseFile } from './db-watch.js';
import type { UiAssets } from './static-ui.js';

export type RunningServer = {
  readonly app: FastifyInstance;
  readonly address: string;
  /** The server's single database connection, shared with background workers. */
  readonly db: Kysely<DB>;
  close(): Promise<void>;
};

export type StartOptions = {
  /** Wakes background work (the outbox worker) after each committed command. */
  onCommitted?: () => void;
  logger?: boolean;
  /** Destination of the log lines (default: Fastify's own, stdout). */
  logStream?: NodeJS.WritableStream;
  /** Called once, with an Italian message, when the database file is deleted or replaced. */
  onDatabaseLost?: (message: string) => void;
  /** How often the database file is checked (ms); 0 disables the periodic check. */
  watchIntervalMs?: number;
  /** Built web interface served next to the API. */
  uiAssets?: UiAssets;
};

/** Opens and migrates the database, builds the app and listens on host:port. */
export async function startServer(
  config: ServerConfig,
  options: StartOptions = {},
): Promise<RunningServer> {
  const handle = openDatabase(config.dbPath);
  let app: FastifyInstance | undefined;
  let watch: DatabaseWatch | undefined;
  try {
    await migrateToLatest(handle.db);
    const application: { current?: FastifyInstance } = {};
    watch = watchDatabaseFile(
      config.dbPath,
      (message) => {
        application.current?.log.error({ dbPath: config.dbPath }, message);
        options.onDatabaseLost?.(message);
      },
      options.watchIntervalMs === undefined ? {} : { intervalMs: options.watchIntervalMs },
    );
    const watching = watch;
    app = buildApp({
      db: handle.db,
      config,
      logger: options.logger ?? true,
      assertDatabaseIntact: () => watching.assertIntact(),
      ...(options.logStream === undefined ? {} : { logStream: options.logStream }),
      ...(options.uiAssets === undefined ? {} : { uiAssets: options.uiAssets }),
      ...(options.onCommitted === undefined ? {} : { onCommitted: options.onCommitted }),
    });
    application.current = app;
    const address = await app.listen({ host: config.host, port: config.port });
    const running = app;
    const close = async () => {
      watching.stop();
      await running.close();
      await handle.close();
    };
    return { app: running, address, db: handle.db, close };
  } catch (error) {
    watch?.stop();
    await app?.close();
    await handle.close();
    throw error;
  }
}
