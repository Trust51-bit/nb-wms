import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

/** Email of the technical user that attributes system-initiated commands. */
export const SYSTEM_USER_EMAIL = 'sistema@nbwms.local';

// M1: idempotent command log, outbox delivery columns, new anomaly types, system user.
const DDL = `
CREATE TABLE COMANDO_ESEGUITO (
  chiave_idempotenza TEXT PRIMARY KEY,
  comando            TEXT NOT NULL,
  impronta_input     TEXT NOT NULL,
  esito              TEXT NOT NULL CHECK (json_valid(esito)),
  id_utente          INTEGER NOT NULL REFERENCES UTENTE(id_utente),
  creato_il          TEXT NOT NULL DEFAULT ${NOW}
);

ALTER TABLE OUTBOX_EVENTO ADD COLUMN destinazione TEXT NOT NULL DEFAULT 'crm';
ALTER TABLE OUTBOX_EVENTO ADD COLUMN ultimo_errore TEXT;
ALTER TABLE OUTBOX_EVENTO ADD COLUMN inviato_il TEXT;

CREATE INDEX ix_outbox_stato ON OUTBOX_EVENTO(stato, prossimo_tentativo);

INSERT INTO TIPO_ANOMALIA (codice, descrizione, blocca_chiusura_carico, richiede_autorizzazione) VALUES
 ('SALDO_DIVERGENTE','Saldo diverso dalla somma dei movimenti',0,1),
 ('AVVISO_CRM_NON_CONSEGNATO','Avviso al CRM non consegnato',0,0),
 ('RISERVA_SCOPERTA','Riserva non coperta dalla quantità disponibile',0,0);

INSERT INTO UTENTE (nome, cognome, email, password_hash, id_ruolo, attivo)
SELECT 'Sistema', 'WMS', '${SYSTEM_USER_EMAIL}', '!', id_ruolo, 1
FROM RUOLO WHERE codice = 'amministratore';
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
