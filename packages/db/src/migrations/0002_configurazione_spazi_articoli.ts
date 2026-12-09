import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// v3 §A–D: configuration, locations, bays, article extension and codes, product units, inbound loads and documents.
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
CREATE TABLE IMPOSTAZIONE (
  chiave        TEXT PRIMARY KEY,
  valore        TEXT NOT NULL,  -- TEXT
  descrizione   TEXT,
  modificato_da INTEGER NULL,
  modificato_il TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (modificato_da) REFERENCES UTENTE(id_utente),
  CHECK (valore IS NULL OR json_valid(valore))
);

CREATE TABLE MOTIVO_BLOCCO (
  codice      TEXT PRIMARY KEY,  -- QUARANTENA, DANNEGGIATO, NON_FUNZIONANTE, ANOMALIA, IN_VERIFICA
  descrizione TEXT NOT NULL,
  attivo      INTEGER NOT NULL DEFAULT 1,
  CHECK (attivo IN (0,1))
);

CREATE TABLE TIPO_ANOMALIA (
  codice                    TEXT PRIMARY KEY,
  descrizione               TEXT NOT NULL,
  blocca_chiusura_carico    INTEGER NOT NULL DEFAULT 1,
  richiede_autorizzazione   INTEGER NOT NULL DEFAULT 0,
  attivo                    INTEGER NOT NULL DEFAULT 1,
  CHECK (blocca_chiusura_carico IN (0,1)),
  CHECK (richiede_autorizzazione IN (0,1)),
  CHECK (attivo IN (0,1))
);

CREATE TABLE UBICAZIONE (
  id_ubicazione INTEGER PRIMARY KEY,
  id_sede       INTEGER NOT NULL,
  codice        TEXT NOT NULL,  -- es. A-01-03-B
  descrizione   TEXT NOT NULL,
  tipo          TEXT NOT NULL,
  zona          TEXT,
  corsia        TEXT,
  scaffale      TEXT,
  livello       TEXT,
  posizione     TEXT,
  capacita_note TEXT,
  attiva        INTEGER NOT NULL DEFAULT 1,
  bloccata      INTEGER NOT NULL DEFAULT 0,  -- es. durante inventario
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  CHECK (tipo IN ('ricevimento','controllo','stoccaggio','prelievo','quarantena',
                  'cross_docking','spedizione','transito','rientri')),
  CHECK (attiva IN (0,1)),
  CHECK (bloccata IN (0,1))
);

CREATE UNIQUE INDEX uq_ubicazione_sede ON UBICAZIONE(id_sede, codice);

CREATE TABLE BAIA (
  id_baia  INTEGER PRIMARY KEY,
  id_sede  INTEGER NOT NULL,
  codice   TEXT NOT NULL,
  tipo     TEXT NOT NULL DEFAULT 'mista',
  attiva   INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  CHECK (tipo IN ('ingresso','uscita','mista')),
  CHECK (attiva IN (0,1))
);

CREATE UNIQUE INDEX uq_baia ON BAIA(id_sede, codice);

CREATE TABLE ARTICOLO_WMS (
  id_articolo           INTEGER PRIMARY KEY,
  gestione              TEXT NOT NULL DEFAULT 'quantita',
  richiede_controllo    INTEGER NOT NULL DEFAULT 1,
  brand_interno         INTEGER NOT NULL DEFAULT 0,  -- componibili a marchio NB
  unita_misura          TEXT NOT NULL DEFAULT 'PZ',
  peso_kg               REAL,
  lunghezza_cm          REAL,
  larghezza_cm          REAL,
  altezza_cm            REAL,
  id_ubicazione_pref    INTEGER NULL,
  FOREIGN KEY (id_articolo)        REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione_pref) REFERENCES UBICAZIONE(id_ubicazione),
  CHECK (gestione IN ('seriale','quantita')),
  CHECK (richiede_controllo IN (0,1)),
  CHECK (brand_interno IN (0,1))
);

CREATE TABLE CODICE_ARTICOLO (
  id_codice           INTEGER PRIMARY KEY,
  id_articolo         INTEGER NOT NULL,
  tipo                TEXT NOT NULL,
  codice              TEXT NOT NULL,
  id_fornitore        INTEGER NULL,
  ambito              INTEGER NOT NULL DEFAULT 0,  -- = id_fornitore per tipo 'fornitore', altrimenti 0 (gestito dall'app)
  quantita_per_codice REAL NOT NULL DEFAULT 1,
  attivo              INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (id_articolo)  REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_fornitore) REFERENCES FORNITORE(id_fornitore),
  CHECK (tipo IN ('sku','ean','gtin','upc','qr','fornitore','produttore','altro')),
  CHECK (quantita_per_codice > 0),
  CHECK (attivo IN (0,1))
);

CREATE UNIQUE INDEX uq_codice ON CODICE_ARTICOLO(tipo, ambito, codice, id_articolo);

CREATE INDEX ix_codice_lookup ON CODICE_ARTICOLO(codice);

CREATE TABLE UNITA_PRODOTTO (
  id_unita_prodotto   INTEGER PRIMARY KEY,
  id_articolo         INTEGER NOT NULL,
  barcode_interno     TEXT NOT NULL,  -- permanente, es. NB00001258
  seriale_produttore  TEXT NULL,
  id_seriale_legacy   INTEGER NULL,  -- collegamento a SERIALE esistente
  presenza            TEXT NOT NULL DEFAULT 'presente',
  stato_stock         TEXT NULL,  -- valorizzato solo se presente
  motivo_blocco       TEXT NULL,
  stato_funzionale    TEXT NOT NULL DEFAULT 'da_verificare',
  id_sede             INTEGER NULL,
  id_ubicazione       INTEGER NULL,
  -- Proprietà: FACOLTATIVA e solo per esemplari rientrati con lo stesso
  -- barcode di un esemplare venduto (decisione del committente).
  proprieta_rientro   TEXT NULL,
  id_ultimo_cliente   INTEGER NULL,  -- dedotto dall'ultima uscita, informativo
  versione            INTEGER NOT NULL DEFAULT 0,  -- blocco ottimistico
  creato_il           TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ubicazione)     REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (motivo_blocco)     REFERENCES MOTIVO_BLOCCO(codice),
  FOREIGN KEY (id_ultimo_cliente) REFERENCES CLIENTE(id_cliente),
  CHECK (presenza IN ('presente','uscito','in_transito')),
  CHECK (stato_stock IS NULL OR stato_stock IN ('controllo','disponibile','bloccato')),
  CHECK (stato_funzionale IN ('da_verificare','funzionante','non_funzionante')),
  CHECK (proprieta_rientro IS NULL OR proprieta_rientro IN ('azienda','cliente','da_verificare'))
);

CREATE UNIQUE INDEX uq_unita_barcode ON UNITA_PRODOTTO(barcode_interno);

CREATE UNIQUE INDEX uq_unita_seriale ON UNITA_PRODOTTO(id_articolo, seriale_produttore);

CREATE INDEX ix_unita_presenza ON UNITA_PRODOTTO(presenza, id_sede);

CREATE TABLE PRENOTAZIONE_BAIA (
  id_prenotazione   INTEGER PRIMARY KEY,
  id_baia           INTEGER NOT NULL,
  id_fornitore      INTEGER NULL,
  id_corriere       INTEGER NULL,
  direzione         TEXT NOT NULL DEFAULT 'ingresso',
  inizio            TEXT NOT NULL,
  fine              TEXT NOT NULL,
  colli_previsti    INTEGER NULL,
  pallet_previsti   INTEGER NULL,
  stato             TEXT NOT NULL DEFAULT 'prenotata',
  note              TEXT,
  creato_da         INTEGER NOT NULL,
  creato_il         TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_baia)      REFERENCES BAIA(id_baia),
  FOREIGN KEY (id_fornitore) REFERENCES FORNITORE(id_fornitore),
  FOREIGN KEY (id_corriere)  REFERENCES CORRIERE(id_corriere),
  FOREIGN KEY (creato_da)    REFERENCES UTENTE(id_utente),
  CHECK (fine > inizio),
  CHECK (direzione IN ('ingresso','uscita')),
  CHECK (stato IN ('prenotata','arrivato','in_scarico','completata','no_show','annullata'))
);

CREATE INDEX ix_pren_baia ON PRENOTAZIONE_BAIA(id_baia, inizio);

CREATE TABLE CARICO_INGRESSO (
  id_carico          INTEGER PRIMARY KEY,
  codice             TEXT NOT NULL,  -- IN-000125
  id_sede            INTEGER NOT NULL,
  id_corriere        INTEGER NULL,
  id_prenotazione    INTEGER NULL,
  targa_mezzo        TEXT,
  autista            TEXT,
  codice_manifesto   TEXT,
  stato              TEXT NOT NULL DEFAULT 'aperto',
  note               TEXT,
  id_utente_apertura INTEGER NOT NULL,
  aperto_il          TEXT NOT NULL DEFAULT ${NOW},
  id_utente_chiusura INTEGER NULL,
  chiuso_il          TEXT NULL,
  motivo_riserva     TEXT,
  id_autorizzato_da  INTEGER NULL,
  FOREIGN KEY (id_sede)            REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_corriere)        REFERENCES CORRIERE(id_corriere),
  FOREIGN KEY (id_prenotazione)    REFERENCES PRENOTAZIONE_BAIA(id_prenotazione),
  FOREIGN KEY (id_utente_apertura) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_utente_chiusura) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_autorizzato_da)  REFERENCES UTENTE(id_utente),
  CHECK (stato IN ('aperto','in_ricezione','da_verificare','chiuso','chiuso_con_riserva'))
);

CREATE UNIQUE INDEX uq_carico_codice ON CARICO_INGRESSO(codice);

CREATE INDEX ix_carico_sede_stato ON CARICO_INGRESSO(id_sede, stato);

CREATE TABLE DOCUMENTO_INGRESSO (
  id_documento       INTEGER PRIMARY KEY,
  tipo               TEXT NOT NULL,
  ambito_emittente   TEXT NOT NULL,  -- 'F:<id_fornitore>' | 'C:<id_cliente>' | 'S:<id_sede>' | 'X:<uuid>'
  id_fornitore       INTEGER NULL,
  id_cliente         INTEGER NULL,
  id_sede_mittente   INTEGER NULL,
  id_ordine_fornitore INTEGER NULL,
  numero             TEXT NOT NULL,
  serie              TEXT NOT NULL DEFAULT '',
  data_documento     TEXT NOT NULL,
  origine            TEXT NOT NULL DEFAULT 'manuale',
  stato              TEXT NOT NULL DEFAULT 'acquisito',
  id_allegato        INTEGER NULL,  -- foto/PDF del cartaceo
  affidabilita_ocr   REAL NULL,
  id_utente_import   INTEGER NOT NULL,
  creato_il          TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_fornitore)        REFERENCES FORNITORE(id_fornitore),
  FOREIGN KEY (id_cliente)          REFERENCES CLIENTE(id_cliente),
  FOREIGN KEY (id_sede_mittente)    REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ordine_fornitore) REFERENCES ORDINE_FORNITORE(id_ordine_fornitore),
  FOREIGN KEY (id_utente_import)    REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('ddt_fornitore','ddt_trasferimento','documento_cliente','asn','senza_documento')),
  CHECK (origine IN ('cartaceo','pdf','ocr','virtuale','edi','csv','api','manuale')),
  CHECK (stato IN ('acquisito','verificato','parziale','riconciliato','contestato')),
  FOREIGN KEY (id_allegato) REFERENCES ALLEGATO(id_allegato)
);

CREATE UNIQUE INDEX uq_documento ON DOCUMENTO_INGRESSO(tipo, ambito_emittente, numero, serie, data_documento);

CREATE TABLE RIGA_DOCUMENTO_INGRESSO (
  id_riga                INTEGER PRIMARY KEY,
  id_documento           INTEGER NOT NULL,
  numero_riga            INTEGER NOT NULL,
  id_articolo            INTEGER NULL,  -- NULL ammesso solo per ricezione provvisoria
  codice_esterno         TEXT,
  descrizione            TEXT NOT NULL,
  quantita_documento     REAL NOT NULL,
  -- contatore di cache: lo aggiorna SOLO il motore di ricezione in transazione;
  -- la fonte di verità è la somma di RICEVIMENTO_RIGA non annullate.
  quantita_ricevuta      REAL NOT NULL DEFAULT 0,
  seriali_documento      TEXT,  -- TEXT array, se presenti sul DDT
  richiede_controllo     INTEGER NOT NULL DEFAULT 1,
  id_riga_ordine_fornitore INTEGER NULL,
  id_ordine_cliente      INTEGER NULL,  -- merce già destinata a un ordine
  FOREIGN KEY (id_documento)             REFERENCES DOCUMENTO_INGRESSO(id_documento),
  FOREIGN KEY (id_articolo)              REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_riga_ordine_fornitore) REFERENCES RIGA_ORDINE_FORNITORE(id_riga_of),
  FOREIGN KEY (id_ordine_cliente)        REFERENCES ORDINE_CLIENTE(id_ordine),
  CHECK (quantita_documento > 0),
  CHECK (quantita_ricevuta >= 0),
  -- nessun CHECK ricevuta <= documento: l'eccedenza viene registrata come
  -- ANOMALIA e bloccata dal motore, non da un vincolo che farebbe perdere l'evento.
  CHECK (richiede_controllo IN (0,1)),
  CHECK (seriali_documento IS NULL OR json_valid(seriali_documento))
);

CREATE UNIQUE INDEX uq_riga_doc ON RIGA_DOCUMENTO_INGRESSO(id_documento, numero_riga);

CREATE INDEX ix_riga_doc_articolo ON RIGA_DOCUMENTO_INGRESSO(id_articolo);

CREATE TABLE CARICO_DOCUMENTO (
  id_carico      INTEGER NOT NULL,
  id_documento   INTEGER NOT NULL,
  associato_da   INTEGER NOT NULL,
  associato_il   TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (id_carico, id_documento),
  FOREIGN KEY (id_carico)    REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_documento) REFERENCES DOCUMENTO_INGRESSO(id_documento),
  FOREIGN KEY (associato_da) REFERENCES UTENTE(id_utente)
);

CREATE TABLE ALLOCAZIONE_CARICO_RIGA (
  id_carico         INTEGER NOT NULL,
  id_riga           INTEGER NOT NULL,
  quantita_allocata REAL NOT NULL,
  PRIMARY KEY (id_carico, id_riga),
  FOREIGN KEY (id_carico) REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_riga)   REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  CHECK (quantita_allocata > 0)
);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
