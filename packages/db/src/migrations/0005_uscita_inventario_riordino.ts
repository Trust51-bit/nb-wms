import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// v3 §I–K: picking, outbound DDT, shipments, transfers, inventory, reorder.
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
CREATE TABLE LISTA_PRELIEVO (
  id_lista     INTEGER PRIMARY KEY,
  codice       TEXT NOT NULL,
  id_sede      INTEGER NOT NULL,
  tipo         TEXT NOT NULL,
  stato        TEXT NOT NULL DEFAULT 'da_fare',
  assegnata_a  INTEGER NULL,
  creata_da    INTEGER NOT NULL,
  creata_il    TEXT NOT NULL DEFAULT ${NOW},
  chiusa_il    TEXT NULL,
  FOREIGN KEY (id_sede)     REFERENCES SEDE(id_sede),
  FOREIGN KEY (assegnata_a) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (creata_da)   REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('ordine','ondata','trasferimento')),
  CHECK (stato IN ('da_fare','in_corso','prelevata','imballata','chiusa','annullata'))
);

CREATE UNIQUE INDEX uq_lista_codice ON LISTA_PRELIEVO(codice);

CREATE TABLE TRASFERIMENTO (
  id_trasferimento  INTEGER PRIMARY KEY,
  codice            TEXT NOT NULL,
  id_sede_da        INTEGER NOT NULL,
  id_sede_a         INTEGER NOT NULL,
  stato             TEXT NOT NULL DEFAULT 'bozza',
  id_ordine_cliente INTEGER NULL,
  creato_da         INTEGER NOT NULL,
  creato_il         TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_sede_da)        REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_sede_a)         REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (creato_da)         REFERENCES UTENTE(id_utente),
  CHECK (id_sede_da <> id_sede_a),
  CHECK (stato IN ('bozza','in_prelievo','spedito','ricevuto_parziale','ricevuto','annullato'))
);

CREATE UNIQUE INDEX uq_trasf_codice ON TRASFERIMENTO(codice);

CREATE TABLE RIGA_PRELIEVO (
  id_riga_prelievo    INTEGER PRIMARY KEY,
  id_lista            INTEGER NOT NULL,
  id_ordine_cliente   INTEGER NULL,
  id_trasferimento    INTEGER NULL,
  id_articolo         INTEGER NOT NULL,
  id_ubicazione       INTEGER NOT NULL,
  quantita_richiesta  REAL NOT NULL,
  quantita_prelevata  REAL NOT NULL DEFAULT 0,
  id_unita_prodotto   INTEGER NULL,
  sequenza            INTEGER NOT NULL DEFAULT 0,  -- percorso ottimizzato
  stato               TEXT NOT NULL DEFAULT 'da_fare',
  FOREIGN KEY (id_lista)          REFERENCES LISTA_PRELIEVO(id_lista),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (id_trasferimento)  REFERENCES TRASFERIMENTO(id_trasferimento),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione)     REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  CHECK (quantita_richiesta > 0),
  CHECK (quantita_prelevata >= 0 AND quantita_prelevata <= quantita_richiesta),
  CHECK (stato IN ('da_fare','prelevata','mancante','annullata'))
);

CREATE INDEX ix_rp_lista ON RIGA_PRELIEVO(id_lista, sequenza);

CREATE TABLE NUMERATORE (
  codice        TEXT NOT NULL,  -- 'DDT_USCITA'
  serie         TEXT NOT NULL DEFAULT '',
  anno          INTEGER NOT NULL,
  ultimo_numero INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (codice, serie, anno)
);

CREATE TABLE DDT_USCITA (
  id_ddt              INTEGER PRIMARY KEY,
  serie               TEXT NOT NULL DEFAULT '',
  anno                INTEGER NOT NULL,
  numero              INTEGER NULL,  -- assegnato solo all'emissione
  stato               TEXT NOT NULL DEFAULT 'bozza',
  data_documento      TEXT NULL,
  ora_inizio_trasporto TEXT NULL,
  causale             TEXT NOT NULL,  -- 'Vendita', 'Trasferimento tra sedi', ...
  id_sede_mittente    INTEGER NOT NULL,
  id_cliente          INTEGER NULL,
  id_sede_destinataria INTEGER NULL,
  destinatario_testo  TEXT NULL,  -- snapshot anagrafico al momento dell'emissione (TEXT)
  luogo_destinazione  TEXT NOT NULL,
  trasporto_a_cura    TEXT NOT NULL,
  id_corriere         INTEGER NULL,
  aspetto_beni        TEXT,
  numero_colli        INTEGER NULL,
  peso_kg             REAL NULL,
  id_trasferimento    INTEGER NULL,
  id_ordine_cliente   INTEGER NULL,
  id_allegato_pdf     INTEGER NULL,
  emesso_da           INTEGER NULL,
  emesso_il           TEXT NULL,
  annullato_motivo    TEXT,
  FOREIGN KEY (id_sede_mittente)     REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_cliente)           REFERENCES CLIENTE(id_cliente),
  FOREIGN KEY (id_sede_destinataria) REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_corriere)          REFERENCES CORRIERE(id_corriere),
  FOREIGN KEY (id_trasferimento)     REFERENCES TRASFERIMENTO(id_trasferimento),
  FOREIGN KEY (id_ordine_cliente)    REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (id_allegato_pdf)      REFERENCES ALLEGATO(id_allegato),
  FOREIGN KEY (emesso_da)            REFERENCES UTENTE(id_utente),
  CHECK (stato IN ('bozza','emesso','annullato')),
  CHECK (trasporto_a_cura IN ('mittente','destinatario','vettore')),
  CHECK (stato = 'bozza' OR (numero IS NOT NULL AND data_documento IS NOT NULL)),
  CHECK (id_cliente IS NOT NULL OR id_sede_destinataria IS NOT NULL OR destinatario_testo IS NOT NULL)
);

CREATE UNIQUE INDEX uq_ddt_numero ON DDT_USCITA(serie, anno, numero);

CREATE TABLE RIGA_DDT_USCITA (
  id_riga_ddt   INTEGER PRIMARY KEY,
  id_ddt        INTEGER NOT NULL,
  numero_riga   INTEGER NOT NULL,
  id_articolo   INTEGER NOT NULL,
  descrizione   TEXT NOT NULL,  -- natura e qualità dei beni
  unita_misura  TEXT NOT NULL DEFAULT 'PZ',
  quantita      REAL NOT NULL,
  seriali       TEXT,  -- TEXT array
  FOREIGN KEY (id_ddt)      REFERENCES DDT_USCITA(id_ddt),
  FOREIGN KEY (id_articolo) REFERENCES ARTICOLO(id_articolo),
  CHECK (quantita > 0),
  CHECK (seriali IS NULL OR json_valid(seriali))
);

CREATE UNIQUE INDEX uq_riga_ddt ON RIGA_DDT_USCITA(id_ddt, numero_riga);

CREATE TABLE SPEDIZIONE_USCITA (
  id_spedizione   INTEGER PRIMARY KEY,
  id_ddt          INTEGER NOT NULL,
  id_corriere     INTEGER NULL,
  tracking        TEXT,
  link_tracking   TEXT,
  stato           TEXT NOT NULL DEFAULT 'preparata',
  origine_stato   TEXT NOT NULL DEFAULT 'manuale',
  aggiornato_il   TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_ddt)      REFERENCES DDT_USCITA(id_ddt),
  FOREIGN KEY (id_corriere) REFERENCES CORRIERE(id_corriere),
  CHECK (stato IN ('preparata','affidata','in_transito','in_consegna','consegnata','eccezione','annullata')),
  CHECK (origine_stato IN ('manuale','api','webhook','multicarrier'))
);

CREATE INDEX ix_sped_tracking ON SPEDIZIONE_USCITA(tracking);

CREATE TABLE SESSIONE_INVENTARIO (
  id_sessione        INTEGER PRIMARY KEY,
  codice             TEXT NOT NULL,
  tipo               TEXT NOT NULL,
  id_sede            INTEGER NOT NULL,
  conta_cieca        INTEGER NOT NULL DEFAULT 1,
  blocca_ubicazioni  INTEGER NOT NULL DEFAULT 0,
  doppia_conta       INTEGER NOT NULL DEFAULT 0,
  soglia_ricontare   REAL NULL,  -- differenza oltre cui si riconta
  stato              TEXT NOT NULL DEFAULT 'bozza',
  data_riferimento   TEXT NULL,  -- istante della fotografia teorica
  creata_da          INTEGER NOT NULL,
  approvata_da       INTEGER NULL,
  approvata_il       TEXT NULL,
  FOREIGN KEY (id_sede)      REFERENCES SEDE(id_sede),
  FOREIGN KEY (creata_da)    REFERENCES UTENTE(id_utente),
  FOREIGN KEY (approvata_da) REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('annuale','ciclico','a_campione','per_ubicazione','per_articolo')),
  CHECK (stato IN ('bozza','in_conta','da_approvare','approvata','annullata')),
  CHECK (conta_cieca IN (0,1)),
  CHECK (blocca_ubicazioni IN (0,1)),
  CHECK (doppia_conta IN (0,1))
);

CREATE UNIQUE INDEX uq_inv_codice ON SESSIONE_INVENTARIO(codice);

CREATE TABLE RIGA_INVENTARIO (
  id_riga_inv         INTEGER PRIMARY KEY,
  id_sessione         INTEGER NOT NULL,
  id_articolo         INTEGER NOT NULL,
  id_ubicazione       INTEGER NOT NULL,
  id_unita_prodotto   INTEGER NULL,
  stato_stock         TEXT NOT NULL DEFAULT 'disponibile',
  quantita_teorica    REAL NOT NULL,  -- non mostrata in conta cieca
  quantita_conta_1    REAL NULL,
  contata_1_da        INTEGER NULL,
  quantita_conta_2    REAL NULL,
  contata_2_da        INTEGER NULL,
  quantita_finale     REAL NULL,
  stato               TEXT NOT NULL DEFAULT 'da_contare',
  id_movimento_rettifica INTEGER NULL,
  FOREIGN KEY (id_sessione)            REFERENCES SESSIONE_INVENTARIO(id_sessione),
  FOREIGN KEY (id_articolo)            REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione)          REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_unita_prodotto)      REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (contata_1_da)           REFERENCES UTENTE(id_utente),
  FOREIGN KEY (contata_2_da)           REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_movimento_rettifica) REFERENCES MOVIMENTO_STOCK(id_movimento),
  CHECK (stato_stock IN ('controllo','disponibile','bloccato')),
  CHECK (stato IN ('da_contare','contata','da_ricontare','approvata','rettificata'))
);

CREATE INDEX ix_rinv ON RIGA_INVENTARIO(id_sessione, stato);

CREATE TABLE PARAMETRO_RIORDINO (
  id_articolo          INTEGER NOT NULL,
  id_sede              INTEGER NOT NULL,
  scorta_minima        REAL NOT NULL DEFAULT 0,
  punto_riordino       REAL NOT NULL DEFAULT 0,
  quantita_riordino    REAL NOT NULL DEFAULT 1,
  scorta_massima       REAL NULL,
  id_fornitore_pref    INTEGER NULL,
  lead_time_giorni     INTEGER NULL,
  rifornimento_da_sede INTEGER NULL,  -- per i negozi: prima la sede centrale
  attivo               INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (id_articolo, id_sede),
  FOREIGN KEY (id_articolo)          REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)              REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_fornitore_pref)    REFERENCES FORNITORE(id_fornitore),
  FOREIGN KEY (rifornimento_da_sede) REFERENCES SEDE(id_sede),
  CHECK (attivo IN (0,1))
);

CREATE TABLE PROPOSTA_RIORDINO (
  id_proposta          INTEGER PRIMARY KEY,
  id_articolo          INTEGER NOT NULL,
  id_sede              INTEGER NOT NULL,
  tipo                 TEXT NOT NULL,
  quantita_proposta    REAL NOT NULL,
  calcolo              TEXT NOT NULL,  -- TEXT: disponibile, riservato, in arrivo, in transito, parametri
  stato                TEXT NOT NULL DEFAULT 'proposta',
  id_ordine_fornitore  INTEGER NULL,
  id_trasferimento     INTEGER NULL,
  decisa_da            INTEGER NULL,
  creata_il            TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_articolo)         REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)             REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ordine_fornitore) REFERENCES ORDINE_FORNITORE(id_ordine_fornitore),
  FOREIGN KEY (id_trasferimento)    REFERENCES TRASFERIMENTO(id_trasferimento),
  FOREIGN KEY (decisa_da)           REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('acquisto','trasferimento')),
  CHECK (quantita_proposta > 0),
  CHECK (stato IN ('proposta','approvata','scartata','eseguita')),
  CHECK (calcolo IS NULL OR json_valid(calcolo))
);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
