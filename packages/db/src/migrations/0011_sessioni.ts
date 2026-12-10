import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// Human login (demo/UI design §Accesso): browser sessions behind an HttpOnly cookie. Only the
// SHA-256 digest of the session token is stored, like integration tokens.
const DDL = `
CREATE TABLE SESSIONE (
  id_sessione INTEGER PRIMARY KEY,
  hash_token  TEXT NOT NULL,
  id_utente   INTEGER NOT NULL,
  creato_il   TEXT NOT NULL DEFAULT ${NOW},
  scade_il    TEXT NOT NULL,
  revocato_il TEXT NULL,
  FOREIGN KEY (id_utente) REFERENCES UTENTE(id_utente)
);

CREATE UNIQUE INDEX uq_sessione_hash ON SESSIONE(hash_token);
CREATE INDEX ix_sessione_utente ON SESSIONE(id_utente);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
