export const PACKAGE = '@nbwms/db';
export { NodeSqliteDialect, type NodeSqliteDialectConfig } from './dialect.js';
export { DbError, toDbError } from './errors.js';
export { MigrationError, migrateToLatest } from './migrate.js';
export { migrations } from './migrations/index.js';
export { type DatabaseHandle, openDatabase } from './open.js';
export type { DB } from './schema.generated.js';
