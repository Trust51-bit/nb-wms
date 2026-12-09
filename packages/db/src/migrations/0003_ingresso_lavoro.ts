import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// v3 §E, F, H: handling units, devices, attachments, scan events, receipts, tasks, anomalies.
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
CREATE TABLE UNITA_LOGISTICA (
  id_ul            INTEGER PRIMARY KEY,
  codice_interno   TEXT NOT NULL,  -- NB-HU-000125-001
  sscc             TEXT NULL,  -- GS1, con cifra di controllo verificata dall'app
  tipo             TEXT NOT NULL DEFAULT 'collo',
  direzione        TEXT NOT NULL,
  id_carico        INTEGER NULL,
  id_spedizione    INTEGER NULL,
  tracking         TEXT,
  stato            TEXT NOT NULL DEFAULT 'attesa',
  id_ubicazione    INTEGER NULL,
  creato_da        INTEGER NOT NULL,
  creato_il        TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (id_carico)     REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_ubicazione) REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (creato_da)     REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('collo','pallet','contenitore')),
  CHECK (direzione IN ('ingresso','uscita','interna')),
  CHECK (stato IN ('attesa','ricevuta','in_controllo','stoccata','cross_docking',
                   'bloccata','preparata','caricata','spedita','annullata')),
  FOREIGN KEY (id_spedizione) REFERENCES SPEDIZIONE_USCITA(id_spedizione)
);

CREATE UNIQUE INDEX uq_ul_interno ON UNITA_LOGISTICA(codice_interno);

CREATE UNIQUE INDEX uq_ul_sscc ON UNITA_LOGISTICA(sscc);

CREATE INDEX ix_ul_carico ON UNITA_LOGISTICA(id_carico, stato);

CREATE INDEX ix_ul_tracking ON UNITA_LOGISTICA(tracking);

CREATE TABLE UNITA_LOGISTICA_CONTENUTO (
  id_contenuto       INTEGER PRIMARY KEY,
  id_ul              INTEGER NOT NULL,
  id_riga            INTEGER NULL,  -- riga documento ingresso
  id_articolo        INTEGER NOT NULL,
  id_unita_prodotto  INTEGER NULL,
  quantita_attesa    REAL NOT NULL DEFAULT 1,
  quantita_ricevuta  REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_riga)           REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  -- corretto rispetto alla v2: lo stesso seriale può ricomparire in carichi
  -- successivi (rientro); è univoco solo dentro la stessa unità logistica.
  CHECK (quantita_attesa > 0)
);

CREATE UNIQUE INDEX uq_contenuto_unita ON UNITA_LOGISTICA_CONTENUTO(id_ul, id_unita_prodotto);

CREATE TABLE DISPOSITIVO (
  id_dispositivo   INTEGER PRIMARY KEY,
  nome             TEXT NOT NULL,
  tipo             TEXT NOT NULL,
  id_sede          INTEGER NULL,
  profilo_scanner  TEXT NOT NULL,  -- TEXT: modalità, prefisso, suffisso, layout tastiera, separatore GS, timeout
  token_hash       TEXT NULL,
  ultimo_contatto  TEXT NULL,
  attivo           INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  CHECK (tipo IN ('postazione','terminale_android','smartphone','tablet')),
  CHECK (attivo IN (0,1)),
  CHECK (profilo_scanner IS NULL OR json_valid(profilo_scanner))
);

CREATE TABLE ALLEGATO (
  id_allegato  INTEGER PRIMARY KEY,
  entita       TEXT NOT NULL,  -- 'ANOMALIA', 'DOCUMENTO_INGRESSO', 'UNITA_PRODOTTO'...
  id_entita    INTEGER NOT NULL,
  percorso     TEXT NOT NULL,
  mime         TEXT NOT NULL,
  sha256       TEXT NOT NULL,
  dimensione   INTEGER NOT NULL,
  caricato_da  INTEGER NOT NULL,
  caricato_il  TEXT NOT NULL DEFAULT ${NOW},
  FOREIGN KEY (caricato_da) REFERENCES UTENTE(id_utente)
);

CREATE INDEX ix_allegato_entita ON ALLEGATO(entita, id_entita);

CREATE TABLE EVENTO_SCANSIONE (
  id_evento            INTEGER PRIMARY KEY,
  chiave_idempotenza   TEXT NOT NULL,  -- UUID generato dal client, anche offline
  contesto             TEXT NOT NULL,
  id_carico            INTEGER NULL,
  id_sessione_inv      INTEGER NULL,
  id_lista_prelievo    INTEGER NULL,
  codice_letto         TEXT NOT NULL,
  simbologia           TEXT NULL,
  dati_gs1             TEXT NULL,  -- TEXT degli AI interpretati: 00, 01, 10, 21...
  esito                TEXT NOT NULL,
  id_utente            INTEGER NOT NULL,
  id_dispositivo       INTEGER NULL,
  origine              TEXT NOT NULL,
  letto_il_client      TEXT NOT NULL,
  ricevuto_il_server   TEXT NOT NULL DEFAULT ${NOW},
  dettaglio            TEXT,
  FOREIGN KEY (id_carico)      REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_utente)      REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_dispositivo) REFERENCES DISPOSITIVO(id_dispositivo),
  CHECK (contesto IN ('ricezione','controllo','stoccaggio','prelievo','imballo','spedizione',
                      'inventario','trasferimento','rientro','consultazione')),
  CHECK (esito IN ('automatico','assistito','non_identificato','duplicato','eccedenza',
                   'bloccato','errore','consultazione')),
  CHECK (origine IN ('ui','api','mcp','offline_sync','import')),
  CHECK (dati_gs1 IS NULL OR json_valid(dati_gs1)),
  FOREIGN KEY (id_sessione_inv) REFERENCES SESSIONE_INVENTARIO(id_sessione),
  FOREIGN KEY (id_lista_prelievo) REFERENCES LISTA_PRELIEVO(id_lista)
);

CREATE UNIQUE INDEX uq_scan_idem ON EVENTO_SCANSIONE(chiave_idempotenza);

CREATE INDEX ix_scan_carico ON EVENTO_SCANSIONE(id_carico, ricevuto_il_server);

CREATE INDEX ix_scan_codice ON EVENTO_SCANSIONE(codice_letto);

CREATE TABLE RICEVIMENTO_RIGA (
  id_ricevimento     INTEGER PRIMARY KEY,
  id_carico          INTEGER NULL,  -- NULL per rientri singoli al banco
  id_riga            INTEGER NULL,
  id_ul              INTEGER NULL,
  id_articolo        INTEGER NOT NULL,
  id_unita_prodotto  INTEGER NULL,
  quantita           REAL NOT NULL,
  id_evento          INTEGER NOT NULL,
  id_movimento       INTEGER NOT NULL,  -- l'INBOUND generato
  stato              TEXT NOT NULL DEFAULT 'registrata',
  FOREIGN KEY (id_carico)         REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_riga)           REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_evento)         REFERENCES EVENTO_SCANSIONE(id_evento),
  FOREIGN KEY (id_movimento)      REFERENCES MOVIMENTO_STOCK(id_movimento),
  CHECK (quantita > 0),
  CHECK (stato IN ('registrata','annullata'))
);

CREATE INDEX ix_ric_riga ON RICEVIMENTO_RIGA(id_riga, stato);

CREATE TABLE TASK_WMS (
  id_task              INTEGER PRIMARY KEY,
  tipo                 TEXT NOT NULL,
  stato                TEXT NOT NULL DEFAULT 'da_fare',
  priorita             INTEGER NOT NULL DEFAULT 50,  -- 0 = massima
  id_sede              INTEGER NOT NULL,
  id_articolo          INTEGER NULL,
  id_unita_prodotto    INTEGER NULL,
  id_ul                INTEGER NULL,
  quantita             REAL NULL,
  id_ubicazione_da     INTEGER NULL,
  id_ubicazione_a      INTEGER NULL,
  destinazione_suggerita TEXT NULL,
  esito                TEXT NULL,
  id_ordine_cliente    INTEGER NULL,
  rif_tipo             TEXT NULL,
  rif_id               INTEGER NULL,
  assegnato_a          INTEGER NULL,
  creato_il            TEXT NOT NULL DEFAULT ${NOW},
  chiuso_da            INTEGER NULL,
  chiuso_il            TEXT NULL,
  note                 TEXT,
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_ubicazione_da)  REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_ubicazione_a)   REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (assegnato_a)       REFERENCES UTENTE(id_utente),
  FOREIGN KEY (chiuso_da)         REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('controllo','smistamento','stoccaggio','prelievo','conta','trasferimento')),
  CHECK (stato IN ('da_fare','in_corso','sospeso','completato','annullato')),
  CHECK (destinazione_suggerita IS NULL OR destinazione_suggerita IN
         ('riserva_ordine','scorta','trasferimento','cross_docking','blocco')),
  CHECK (esito IS NULL OR esito IN ('conforme','non_conforme','funzionante','non_funzionante','eseguito'))
);

CREATE INDEX ix_task_coda ON TASK_WMS(id_sede, tipo, stato, priorita);

CREATE INDEX ix_task_utente ON TASK_WMS(assegnato_a, stato);

CREATE TABLE ANOMALIA (
  id_anomalia         INTEGER PRIMARY KEY,
  tipo                TEXT NOT NULL,
  contesto            TEXT NOT NULL,
  id_sede             INTEGER NOT NULL,
  id_carico           INTEGER NULL,  -- non obbligatorio (corretto rispetto alla v2)
  id_ul               INTEGER NULL,
  id_riga             INTEGER NULL,
  id_unita_prodotto   INTEGER NULL,
  id_evento           INTEGER NULL,
  codice_letto        TEXT,
  descrizione         TEXT NOT NULL,
  stato               TEXT NOT NULL DEFAULT 'aperta',
  id_utente           INTEGER NOT NULL,
  id_autorizzata_da   INTEGER NULL,
  risoluzione         TEXT,
  creata_il           TEXT NOT NULL DEFAULT ${NOW},
  chiusa_il           TEXT NULL,
  FOREIGN KEY (tipo)              REFERENCES TIPO_ANOMALIA(codice),
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_carico)         REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_riga)           REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_evento)         REFERENCES EVENTO_SCANSIONE(id_evento),
  FOREIGN KEY (id_utente)         REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_autorizzata_da) REFERENCES UTENTE(id_utente),
  CHECK (stato IN ('aperta','in_verifica','risolta','autorizzata','annullata'))
);

CREATE INDEX ix_anomalia_stato ON ANOMALIA(id_sede, stato, creata_il);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
