import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// v3 §L–M: label printing, access tokens, connectors, outbox, exports, audit.
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
CREATE TABLE STAMPANTE_ETICHETTE (
  id_stampante  INTEGER PRIMARY KEY,
  nome          TEXT NOT NULL,
  id_sede       INTEGER NULL,
  linguaggio    TEXT NOT NULL,
  connessione   TEXT NOT NULL,
  indirizzo     TEXT NULL,  -- IP/host per tcp_raw
  porta         INTEGER NULL DEFAULT 9100,
  coda_os       TEXT NULL,  -- nome stampante del sistema operativo
  dpi           INTEGER NOT NULL DEFAULT 203,
  larghezza_mm  REAL NOT NULL,
  altezza_mm    REAL NOT NULL,
  attiva        INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  CHECK (linguaggio IN ('ZPL','EPL','TSPL','DPL','IPL','SBPL','PDF')),
  CHECK (connessione IN ('tcp_raw','spooler_os','bridge')),
  CHECK (attiva IN (0,1))
);

CREATE TABLE MODELLO_ETICHETTA (
  id_modello   INTEGER PRIMARY KEY,
  codice       TEXT NOT NULL,
  uso          TEXT NOT NULL,
  linguaggio   TEXT NOT NULL,
  larghezza_mm REAL NOT NULL,
  altezza_mm   REAL NOT NULL,
  corpo        TEXT NOT NULL,  -- template con segnaposto {{barcode_interno}}, {{sscc}}...
  versione     INTEGER NOT NULL DEFAULT 1,
  attivo       INTEGER NOT NULL DEFAULT 1,
  CHECK (uso IN ('prodotto','collo','pallet_sscc','ubicazione','spedizione','documento')),
  CHECK (attivo IN (0,1))
);

CREATE UNIQUE INDEX uq_modello ON MODELLO_ETICHETTA(codice, linguaggio, versione);

CREATE TABLE LAVORO_STAMPA (
  id_lavoro     INTEGER PRIMARY KEY,
  id_stampante  INTEGER NOT NULL,
  id_modello    INTEGER NOT NULL,
  dati          TEXT NOT NULL,  -- TEXT dei valori
  copie         INTEGER NOT NULL DEFAULT 1,
  stato         TEXT NOT NULL DEFAULT 'in_coda',
  tentativi     INTEGER NOT NULL DEFAULT 0,
  errore        TEXT,
  creato_da     INTEGER NOT NULL,
  creato_il     TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_stampante) REFERENCES STAMPANTE_ETICHETTE(id_stampante),
  FOREIGN KEY (id_modello)   REFERENCES MODELLO_ETICHETTA(id_modello),
  FOREIGN KEY (creato_da)    REFERENCES UTENTE(id_utente),
  CHECK (copie BETWEEN 1 AND 500),
  CHECK (stato IN ('in_coda','inviato','errore','annullato')),
  CHECK (dati IS NULL OR json_valid(dati))
);

CREATE TABLE TOKEN_ACCESSO (
  id_token      INTEGER PRIMARY KEY,
  nome          TEXT NOT NULL,
  tipo          TEXT NOT NULL,
  hash_token    TEXT NOT NULL,  -- mai il token in chiaro
  ambiti        TEXT NOT NULL,  -- TEXT: ['wms:read','wms:receive',...]
  id_utente_tecnico INTEGER NOT NULL,  -- l'utente a cui sono attribuite le azioni
  scade_il      TEXT NULL,
  revocato_il   TEXT NULL,
  creato_da     INTEGER NOT NULL,
  creato_il     TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_utente_tecnico) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (creato_da)         REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('agente_mcp','integrazione','dispositivo')),
  CHECK (ambiti IS NULL OR json_valid(ambiti))
);

CREATE UNIQUE INDEX uq_token_hash ON TOKEN_ACCESSO(hash_token);

CREATE TABLE CONNETTORE (
  codice     TEXT PRIMARY KEY,  -- 'ocr','csv_import','edi_asn','corriere_brt','ecommerce_x'...
  tipo       TEXT NOT NULL,
  attivo     INTEGER NOT NULL DEFAULT 0,  -- canali online e corrieri: spenti di default
  config     TEXT NOT NULL,  -- TEXT (segreti cifrati, mai in chiaro)
  ultimo_esito TEXT,
  aggiornato_il TEXT NOT NULL DEFAULT ${NOW},
  CHECK (tipo IN ('documenti','corriere','canale_online','export','altro')),
  CHECK (attivo IN (0,1)),
  CHECK (config IS NULL OR json_valid(config))
);

CREATE TABLE OUTBOX_EVENTO (
  id_evento    INTEGER PRIMARY KEY,
  tipo         TEXT NOT NULL,  -- 'carico.chiuso','ddt.emesso','stock.disponibile'...
  payload      TEXT NOT NULL,
  stato        TEXT NOT NULL DEFAULT 'da_inviare',
  tentativi    INTEGER NOT NULL DEFAULT 0,
  prossimo_tentativo TEXT NULL,
  creato_il    TEXT NOT NULL DEFAULT ${NOW},
  CHECK (stato IN ('da_inviare','inviato','errore','scartato'))
);

CREATE INDEX ix_outbox ON OUTBOX_EVENTO(stato, prossimo_tentativo);

CREATE TABLE ESPORTAZIONE (
  id_esportazione INTEGER PRIMARY KEY,
  tipo            TEXT NOT NULL,
  formato         TEXT NOT NULL,
  riferimento     TEXT,  -- es. numero preventivo
  destinatario    TEXT,
  id_allegato     INTEGER NOT NULL,
  creato_da       INTEGER NOT NULL,
  creato_il       TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_allegato) REFERENCES ALLEGATO(id_allegato),
  FOREIGN KEY (creato_da)   REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('preventivo','giacenze','movimenti','inventario','anomalie','kpi')),
  CHECK (formato IN ('xlsx','csv','json','pdf','xml'))
);

CREATE TABLE AUDIT_EVENTO (
  id_audit     INTEGER PRIMARY KEY,
  attore_tipo  TEXT NOT NULL,
  id_utente    INTEGER NULL,
  id_token     INTEGER NULL,
  id_dispositivo INTEGER NULL,
  azione       TEXT NOT NULL,  -- nome del comando, es. 'receive.scan'
  entita       TEXT NULL,
  id_entita    INTEGER NULL,
  prima        TEXT NULL,  -- TEXT
  dopo         TEXT NULL,  -- TEXT
  origine      TEXT NOT NULL,
  ip           TEXT NULL,
  registrato_il TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_utente)      REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_token)       REFERENCES TOKEN_ACCESSO(id_token),
  FOREIGN KEY (id_dispositivo) REFERENCES DISPOSITIVO(id_dispositivo),
  CHECK (attore_tipo IN ('utente','agente_mcp','integrazione','dispositivo','sistema')),
  CHECK (origine IN ('ui','api','mcp','offline_sync','import','sistema')),
  CHECK (prima IS NULL OR json_valid(prima)),
  CHECK (dopo IS NULL OR json_valid(dopo))
);

CREATE INDEX ix_audit ON AUDIT_EVENTO(entita, id_entita, registrato_il);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
