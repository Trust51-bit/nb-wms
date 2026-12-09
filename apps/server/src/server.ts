import { type DB, migrateToLatest, openDatabase } from '@nbwms/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { buildApp } from './app.js';
import type { ServerConfig } from './config.js';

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
};

/** Opens and migrates the database, builds the app and listens on host:port. */
export async function startServer(
  config: ServerConfig,
  options: StartOptions = {},
): Promise<RunningServer> {
  const handle = openDatabase(config.dbPath);
  let app: FastifyInstance | undefined;
  try {
    await migrateToLatest(handle.db);
    app = buildApp({
      db: handle.db,
      config,
      logger: options.logger ?? true,
      ...(options.onCommitted === undefined ? {} : { onCommitted: options.onCommitted }),
    });
    const address = await app.listen({ host: config.host, port: config.port });
    const running = app;
    const close = async () => {
      await running.close();
      await handle.close();
    };
    return { app: running, address, db: handle.db, close };
  } catch (error) {
    await app?.close();
    await handle.close();
    throw error;
  }
}
