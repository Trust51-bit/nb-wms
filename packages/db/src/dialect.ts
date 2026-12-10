import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  CompiledQuery as Compiled,
  type CompiledQuery,
  type DatabaseConnection,
  type DatabaseIntrospector,
  type Dialect,
  type DialectAdapter,
  type Driver,
  Kysely,
  type KyselyConfig,
  type QueryCompiler,
  type QueryResult,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type Transaction,
  type TransactionBuilder,
} from 'kysely';
import { DbError, toDbError } from './errors.js';
import { toSqliteParameters } from './params.js';

/**
 * Marks the async context of a transaction callback as the holder of a database connection.
 * Acquiring the same connection again from that context would wait forever (single connection),
 * so the driver fails fast instead.
 */
const connectionHolder = new AsyncLocalStorage<DatabaseSync>();

export interface NodeSqliteDialectConfig {
  readonly database: DatabaseSync;
}

class NodeSqliteConnection implements DatabaseConnection {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
    try {
      const parameters = toSqliteParameters(compiledQuery.parameters) as SQLInputValue[];
      const statement = this.#db.prepare(compiledQuery.sql);
      if (statement.columns().length > 0) {
        return { rows: statement.all(...parameters) as R[] };
      }
      const { changes, lastInsertRowid } = statement.run(...parameters);
      return {
        rows: [],
        insertId: BigInt(lastInsertRowid),
        numAffectedRows: BigInt(changes),
      };
    } catch (error) {
      throw toDbError(error);
    }
  }

  // biome-ignore lint/correctness/useYield: streaming is not supported, the generator only throws
  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error('Streaming is not supported by NodeSqliteDialect');
  }
}

/**
 * Single-connection driver. It queues connection users (a transaction holds the connection
 * until it ends) and fails fast on re-entrant use from a transaction callback.
 * Write transactions start with BEGIN IMMEDIATE (CONTEXT §5.4).
 */
class NodeSqliteDriver implements Driver {
  readonly #connection: NodeSqliteConnection;
  readonly #db: DatabaseSync;
  #queue: Promise<void> = Promise.resolve();
  #release: (() => void) | undefined;

  constructor(config: NodeSqliteDialectConfig) {
    this.#db = config.database;
    this.#connection = new NodeSqliteConnection(config.database);
  }

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    if (connectionHolder.getStore() === this.#db) {
      throw new DbError(
        'The database was used through the outer handle inside a transaction: use the transaction object (trx)',
        'DB_REENTRANT_CONNECTION',
      );
    }
    const previous = this.#queue;
    let release!: () => void;
    this.#queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    this.#release = release;
    return this.#connection;
  }

  async releaseConnection(): Promise<void> {
    const release = this.#release;
    this.#release = undefined;
    release?.();
  }

  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(Compiled.raw('begin immediate'));
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(Compiled.raw('commit'));
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    // SQLITE_FULL, I/O errors and the like make SQLite roll back by itself. A second ROLLBACK
    // would fail with "no transaction is active" and hide the error that really happened.
    if (!this.#db.isTransaction) return;
    await connection.executeQuery(Compiled.raw('rollback'));
  }

  async destroy(): Promise<void> {
    if (this.#db.isOpen) {
      this.#db.close();
    }
  }
}

/**
 * - SQLite supports transactional DDL: let the migrator wrap migrations in one transaction.
 * - Connection serialization is done by NodeSqliteDriver (which can detect re-entrant use),
 *   so Kysely's own mutex for single-connection adapters is switched off.
 */
class NodeSqliteAdapter extends SqliteAdapter {
  override get supportsTransactionalDdl(): boolean {
    return true;
  }

  override get supportsMultipleConnections(): boolean {
    return true;
  }
}

export class NodeSqliteDialect implements Dialect {
  readonly #config: NodeSqliteDialectConfig;

  constructor(config: NodeSqliteDialectConfig) {
    this.#config = config;
  }

  createDriver(): Driver {
    return new NodeSqliteDriver(this.#config);
  }

  createQueryCompiler(): QueryCompiler {
    return new SqliteQueryCompiler();
  }

  createAdapter(): DialectAdapter {
    return new NodeSqliteAdapter();
  }

  // biome-ignore lint/suspicious/noExplicitAny: Kysely's introspector signature takes Kysely<any>
  createIntrospector(db: Kysely<any>): DatabaseIntrospector {
    return new SqliteIntrospector(db);
  }
}

/** Kysely whose transaction callbacks are marked as connection holders (see connectionHolder). */
class NodeSqliteKysely<DB> extends Kysely<DB> {
  readonly #database: DatabaseSync;

  constructor(database: DatabaseSync, config: Omit<KyselyConfig, 'dialect'>) {
    super({ ...config, dialect: new NodeSqliteDialect({ database }) });
    this.#database = database;
  }

  override transaction(): TransactionBuilder<DB> {
    const builder = super.transaction();
    const database = this.#database;
    const execute = builder.execute.bind(builder);
    return Object.assign(Object.create(builder) as TransactionBuilder<DB>, {
      execute: <T>(callback: (trx: Transaction<DB>) => Promise<T>): Promise<T> =>
        execute((trx) => connectionHolder.run(database, () => callback(trx))),
    });
  }
}

/** Creates the Kysely instance used by the application on a `node:sqlite` database. */
export function createKysely<DB>(
  database: DatabaseSync,
  config: Omit<KyselyConfig, 'dialect'> = {},
): Kysely<DB> {
  return new NodeSqliteKysely<DB>(database, config);
}
