export const PACKAGE = '@nbwms/db';
export { createKysely, NodeSqliteDialect, type NodeSqliteDialectConfig } from './dialect.js';
export { DbError, isBusyError, toDbError } from './errors.js';
export { generateTypes } from './gen-types.js';
export { MigrationError, migrateToLatest } from './migrate.js';
export { SYSTEM_USER_EMAIL } from './migrations/0009_comandi_outbox_sistema.js';
export { EXPECTED_TABLES, EXPECTED_VIEWS, migrations } from './migrations/index.js';
export { type DatabaseHandle, openDatabase } from './open.js';
export type { DB } from './schema.generated.js';
