import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// v3 §G: immutable stock ledger, balances (projection), reservations.
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
CREATE TABLE MOVIMENTO_STOCK (
  id_movimento        INTEGER PRIMARY KEY,
  tipo                TEXT NOT NULL,
  id_articolo         INTEGER NOT NULL,
  id_unita_prodotto   INTEGER NULL,
  quantita            REAL NOT NULL,
  id_sede             INTEGER NOT NULL,
  id_ubicazione_da    INTEGER NULL,
  id_ubicazione_a     INTEGER NULL,
  stato_da            TEXT NULL,
  stato_a             TEXT NULL,
  motivo_blocco       TEXT NULL,
  -- Etichetta facoltativa: compare SOLO con modulo.resi=true (es. 'RESO_CLIENTE').
  -- Non cambia il tipo di movimento né le regole di giacenza.
  contesto_operativo  TEXT NULL,
  rif_tipo            TEXT NULL,  -- 'RICEVIMENTO_RIGA','RIGA_PRELIEVO','TRASFERIMENTO','RIGA_INVENTARIO'...
  rif_id              INTEGER NULL,
  id_carico           INTEGER NULL,
  id_movimento_stornato INTEGER NULL,  -- correzione per storno
  id_utente           INTEGER NOT NULL,
  origine             TEXT NOT NULL,
  chiave_idempotenza  TEXT NOT NULL,
  nota                TEXT,
  registrato_il       TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_articolo)           REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto)     REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_sede)               REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ubicazione_da)      REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_ubicazione_a)       REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (motivo_blocco)         REFERENCES MOTIVO_BLOCCO(codice),
  FOREIGN KEY (id_carico)             REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_movimento_stornato) REFERENCES MOVIMENTO_STOCK(id_movimento),
  FOREIGN KEY (id_utente)             REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('INBOUND','OUTBOUND','TRANSFER','STOCK_BLOCK','STOCK_RELEASE',
                  'ADJUSTMENT_IN','ADJUSTMENT_OUT')),
  CHECK (quantita > 0),
  CHECK (stato_da IS NULL OR stato_da IN ('controllo','disponibile','bloccato')),
  CHECK (stato_a  IS NULL OR stato_a  IN ('controllo','disponibile','bloccato')),
  CHECK (origine IN ('ui','api','mcp','offline_sync','import','sistema'))
);

CREATE UNIQUE INDEX uq_mov_idem ON MOVIMENTO_STOCK(chiave_idempotenza);

CREATE INDEX ix_mov_articolo ON MOVIMENTO_STOCK(id_articolo, registrato_il);

CREATE INDEX ix_mov_unita ON MOVIMENTO_STOCK(id_unita_prodotto, registrato_il);

CREATE INDEX ix_mov_rif ON MOVIMENTO_STOCK(rif_tipo, rif_id);

CREATE TABLE SALDO_STOCK (
  id_articolo   INTEGER NOT NULL,
  id_ubicazione INTEGER NOT NULL,
  stato_stock   TEXT NOT NULL,
  quantita      REAL NOT NULL DEFAULT 0,
  aggiornato_il TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (id_articolo, id_ubicazione, stato_stock),
  FOREIGN KEY (id_articolo)   REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione) REFERENCES UBICAZIONE(id_ubicazione),
  CHECK (stato_stock IN ('controllo','disponibile','bloccato')),
  CHECK (quantita >= 0)
);

CREATE TABLE RISERVA (
  id_riserva         INTEGER PRIMARY KEY,
  id_articolo        INTEGER NOT NULL,
  id_sede            INTEGER NOT NULL,
  id_unita_prodotto  INTEGER NULL,
  quantita           REAL NOT NULL,
  id_ordine_cliente  INTEGER NULL,
  rif_tipo           TEXT NULL,  -- es. 'TRASFERIMENTO', 'ASSEMBLAGGIO' (se confermato)
  rif_id             INTEGER NULL,
  stato              TEXT NOT NULL DEFAULT 'attiva',
  creato_da          INTEGER NOT NULL,
  creato_il          TEXT NOT NULL DEFAULT ${NOW},
  chiuso_il          TEXT NULL,
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (creato_da)         REFERENCES UTENTE(id_utente),
  CHECK (quantita > 0),
  CHECK (stato IN ('attiva','consumata','rilasciata'))
);

CREATE INDEX ix_riserva ON RISERVA(id_articolo, id_sede, stato);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
