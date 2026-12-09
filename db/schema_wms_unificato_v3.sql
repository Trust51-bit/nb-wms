-- =====================================================================
-- NB Computers · WMS Multi-DDT · MODELLO DATI UNIFICATO v3
-- Database di produzione: MySQL 8.4 LTS oppure MariaDB 10.11 / 11.4 LTS
-- Edizione desktop di prova: stesso modello su SQLite (node:sqlite),
-- generato dalle migrazioni del progetto, NON da questo file.
--
-- STATO: bozza di riferimento per gli agenti. Va validata contro
-- schema_crm_nb_computers.sql (54 tabelle), che non è stato fornito.
-- I nomi delle tabelle esistenti usati qui (SEDE, UTENTE, ARTICOLO,
-- FORNITORE, CLIENTE, CORRIERE, ORDINE_FORNITORE, RIGA_ORDINE_FORNITORE,
-- ORDINE_CLIENTE) vanno confermati.
--
-- SOSTITUISCE la migrazione v2 (wms_multiddt_migration_v2.sql):
-- non applicare la v2. Le differenze sono elencate in CONTEXT.md §14.
--
-- Principi:
--  1. Il carico fisico è separato dai documenti.
--  2. Ogni variazione di giacenza è una riga immutabile di MOVIMENTO_STOCK
--     con causale GENERICA (INBOUND, OUTBOUND, TRANSFER, STOCK_BLOCK,
--     STOCK_RELEASE, ADJUSTMENT_IN, ADJUSTMENT_OUT). Le correzioni si fanno
--     con movimenti di storno, mai con UPDATE o DELETE.
--  3. Giacenza fisica, stato (controllo / disponibile / bloccato) e
--     impegno (riserve) sono tre informazioni distinte.
--  4. Tutta la merce in ingresso, nuova o rientrata, entra in stato
--     'controllo' e diventa 'disponibile' solo dopo una decisione umana.
--  5. Un esemplare serializzato ha un'identità permanente (UNITA_PRODOTTO):
--     può entrare e uscire più volte nel suo ciclo di vita.
--  6. Niente ENUM: stati come VARCHAR + CHECK (portabili su SQLite);
--     valori configurabili in tabelle di lookup.
-- =====================================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------------------
-- A. CONFIGURAZIONE E LOOKUP
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS IMPOSTAZIONE (
  chiave        VARCHAR(80) PRIMARY KEY,
  valore        TEXT NOT NULL,              -- JSON
  descrizione   VARCHAR(255),
  modificato_da INT NULL,
  modificato_il DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (modificato_da) REFERENCES UTENTE(id_utente)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Esempi di chiavi: modulo.resi=false, modulo.canali_online=false,
-- modulo.prenotazione_baie=true, ricezione.richiede_controllo=true,
-- inventario.conta_cieca_default=true, riordino.frequenza='giornaliera'

CREATE TABLE IF NOT EXISTS MOTIVO_BLOCCO (
  codice      VARCHAR(30) PRIMARY KEY,      -- QUARANTENA, DANNEGGIATO, NON_FUNZIONANTE, ANOMALIA, IN_VERIFICA
  descrizione VARCHAR(120) NOT NULL,
  attivo      BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS TIPO_ANOMALIA (
  codice                    VARCHAR(40) PRIMARY KEY,
  descrizione               VARCHAR(160) NOT NULL,
  blocca_chiusura_carico    BOOLEAN NOT NULL DEFAULT TRUE,
  richiede_autorizzazione   BOOLEAN NOT NULL DEFAULT FALSE,
  attivo                    BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- MERCE_SENZA_DDT, DDT_SENZA_MERCE, ECCEDENZA, MANCANZA, BARCODE_ILLEGGIBILE,
-- CODICE_NON_IDENTIFICATO, SCANSIONE_DUPLICATA, DDT_DUPLICATO, DANNEGGIAMENTO,
-- ARTICOLO_IN_PIU_DDT, DDT_TARDIVO, PALLET_MISTO, DESTINAZIONE_ERRATA,
-- SERIALE_DIVERSO, UNITA_GIA_PRESENTE, CONFLITTO_SINCRONIZZAZIONE, ALTRO

-- ---------------------------------------------------------------------
-- B. UBICAZIONI, BAIE, ESTENSIONE ARTICOLO, CODICI
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS UBICAZIONE (
  id_ubicazione BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_sede       INT NOT NULL,
  codice        VARCHAR(30) NOT NULL,       -- es. A-01-03-B
  descrizione   VARCHAR(120) NOT NULL,
  tipo          VARCHAR(20) NOT NULL,
  zona          VARCHAR(20),
  corsia        VARCHAR(10),
  scaffale      VARCHAR(10),
  livello       VARCHAR(10),
  posizione     VARCHAR(10),
  capacita_note VARCHAR(120),
  attiva        BOOLEAN NOT NULL DEFAULT TRUE,
  bloccata      BOOLEAN NOT NULL DEFAULT FALSE,  -- es. durante inventario
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  UNIQUE KEY uq_ubicazione_sede (id_sede, codice),
  CHECK (tipo IN ('ricevimento','controllo','stoccaggio','prelievo','quarantena',
                  'cross_docking','spedizione','transito','rientri'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Ogni sede ha almeno: RIC (ricevimento), CTRL (controllo), QUAR (quarantena),
-- SPED (spedizione) e TRANSITO (ubicazione virtuale per la merce in viaggio).

CREATE TABLE IF NOT EXISTS BAIA (
  id_baia  BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_sede  INT NOT NULL,
  codice   VARCHAR(20) NOT NULL,
  tipo     VARCHAR(10) NOT NULL DEFAULT 'mista',
  attiva   BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  UNIQUE KEY uq_baia (id_sede, codice),
  CHECK (tipo IN ('ingresso','uscita','mista'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Estensione WMS dell'anagrafica esistente: non si altera ARTICOLO.
CREATE TABLE IF NOT EXISTS ARTICOLO_WMS (
  id_articolo           INT PRIMARY KEY,
  gestione              VARCHAR(10) NOT NULL DEFAULT 'quantita',
  richiede_controllo    BOOLEAN NOT NULL DEFAULT TRUE,
  brand_interno         BOOLEAN NOT NULL DEFAULT FALSE,  -- componibili a marchio NB
  unita_misura          VARCHAR(10) NOT NULL DEFAULT 'PZ',
  peso_kg               DECIMAL(10,3),
  lunghezza_cm          DECIMAL(8,2),
  larghezza_cm          DECIMAL(8,2),
  altezza_cm            DECIMAL(8,2),
  id_ubicazione_pref    BIGINT NULL,
  FOREIGN KEY (id_articolo)        REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione_pref) REFERENCES UBICAZIONE(id_ubicazione),
  CHECK (gestione IN ('seriale','quantita'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Codici alternativi. Il codice fornitore è univoco solo per fornitore;
-- EAN/GTIN può legittimamente identificare più articoli (es. confezioni):
-- in quel caso la scansione chiede una scelta assistita.
CREATE TABLE IF NOT EXISTS CODICE_ARTICOLO (
  id_codice           BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_articolo         INT NOT NULL,
  tipo                VARCHAR(12) NOT NULL,
  codice              VARCHAR(100) NOT NULL,
  id_fornitore        INT NULL,
  ambito              INT NOT NULL DEFAULT 0,   -- = id_fornitore per tipo 'fornitore', altrimenti 0 (gestito dall'app)
  quantita_per_codice DECIMAL(10,2) NOT NULL DEFAULT 1,
  attivo              BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (id_articolo)  REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_fornitore) REFERENCES FORNITORE(id_fornitore),
  UNIQUE KEY uq_codice (tipo, ambito, codice, id_articolo),
  INDEX ix_codice_lookup (codice),
  CHECK (tipo IN ('sku','ean','gtin','upc','qr','fornitore','produttore','altro')),
  CHECK (quantita_per_codice > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- C. IDENTITÀ PERMANENTE DEGLI ESEMPLARI SERIALIZZATI
--    (sostituisce/estende SERIALE: vedere CONTEXT.md §6.3)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS UNITA_PRODOTTO (
  id_unita_prodotto   BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_articolo         INT NOT NULL,
  barcode_interno     VARCHAR(40) NOT NULL,     -- permanente, es. NB00001258
  seriale_produttore  VARCHAR(80) NULL,
  id_seriale_legacy   INT NULL,                 -- collegamento a SERIALE esistente
  presenza            VARCHAR(12) NOT NULL DEFAULT 'presente',
  stato_stock         VARCHAR(12) NULL,         -- valorizzato solo se presente
  motivo_blocco       VARCHAR(30) NULL,
  stato_funzionale    VARCHAR(16) NOT NULL DEFAULT 'da_verificare',
  id_sede             INT NULL,
  id_ubicazione       BIGINT NULL,
  -- Proprietà: FACOLTATIVA e solo per esemplari rientrati con lo stesso
  -- barcode di un esemplare venduto (decisione del committente).
  proprieta_rientro   VARCHAR(16) NULL,
  id_ultimo_cliente   INT NULL,                 -- dedotto dall'ultima uscita, informativo
  versione            INT NOT NULL DEFAULT 0,   -- blocco ottimistico
  creato_il           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ubicazione)     REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (motivo_blocco)     REFERENCES MOTIVO_BLOCCO(codice),
  FOREIGN KEY (id_ultimo_cliente) REFERENCES CLIENTE(id_cliente),
  UNIQUE KEY uq_unita_barcode (barcode_interno),
  UNIQUE KEY uq_unita_seriale (id_articolo, seriale_produttore),
  INDEX ix_unita_presenza (presenza, id_sede),
  CHECK (presenza IN ('presente','uscito','in_transito')),
  CHECK (stato_stock IS NULL OR stato_stock IN ('controllo','disponibile','bloccato')),
  CHECK (stato_funzionale IN ('da_verificare','funzionante','non_funzionante')),
  CHECK (proprieta_rientro IS NULL OR proprieta_rientro IN ('azienda','cliente','da_verificare'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- D. INGRESSO: CARICHI, DOCUMENTI, ALLOCAZIONI
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS PRENOTAZIONE_BAIA (
  id_prenotazione   BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_baia           BIGINT NOT NULL,
  id_fornitore      INT NULL,
  id_corriere       INT NULL,
  direzione         VARCHAR(8) NOT NULL DEFAULT 'ingresso',
  inizio            DATETIME NOT NULL,
  fine              DATETIME NOT NULL,
  colli_previsti    INT NULL,
  pallet_previsti   INT NULL,
  stato             VARCHAR(12) NOT NULL DEFAULT 'prenotata',
  note              VARCHAR(255),
  creato_da         INT NOT NULL,
  creato_il         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_baia)      REFERENCES BAIA(id_baia),
  FOREIGN KEY (id_fornitore) REFERENCES FORNITORE(id_fornitore),
  FOREIGN KEY (id_corriere)  REFERENCES CORRIERE(id_corriere),
  FOREIGN KEY (creato_da)    REFERENCES UTENTE(id_utente),
  INDEX ix_pren_baia (id_baia, inizio),
  CHECK (fine > inizio),
  CHECK (direzione IN ('ingresso','uscita')),
  CHECK (stato IN ('prenotata','arrivato','in_scarico','completata','no_show','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- La sovrapposizione di prenotazioni sulla stessa baia è controllata dall'app in transazione.

CREATE TABLE IF NOT EXISTS CARICO_INGRESSO (
  id_carico          BIGINT AUTO_INCREMENT PRIMARY KEY,
  codice             VARCHAR(24) NOT NULL,      -- IN-000125
  id_sede            INT NOT NULL,
  id_corriere        INT NULL,
  id_prenotazione    BIGINT NULL,
  targa_mezzo        VARCHAR(30),
  autista            VARCHAR(120),
  codice_manifesto   VARCHAR(60),
  stato              VARCHAR(20) NOT NULL DEFAULT 'aperto',
  note               TEXT,
  id_utente_apertura INT NOT NULL,
  aperto_il          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_utente_chiusura INT NULL,
  chiuso_il          DATETIME NULL,
  motivo_riserva     VARCHAR(255),
  id_autorizzato_da  INT NULL,
  FOREIGN KEY (id_sede)            REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_corriere)        REFERENCES CORRIERE(id_corriere),
  FOREIGN KEY (id_prenotazione)    REFERENCES PRENOTAZIONE_BAIA(id_prenotazione),
  FOREIGN KEY (id_utente_apertura) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_utente_chiusura) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_autorizzato_da)  REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_carico_codice (codice),
  INDEX ix_carico_sede_stato (id_sede, stato),
  CHECK (stato IN ('aperto','in_ricezione','da_verificare','chiuso','chiuso_con_riserva'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Documento in ingresso generalizzato: DDT fornitore, DDT di trasferimento
-- da altra sede, documento del cliente che restituisce merce, preavviso ASN,
-- oppure ricezione provvisoria senza documento (non fiscalmente valida).
CREATE TABLE IF NOT EXISTS DOCUMENTO_INGRESSO (
  id_documento       BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo               VARCHAR(20) NOT NULL,
  ambito_emittente   VARCHAR(30) NOT NULL,     -- 'F:<id_fornitore>' | 'C:<id_cliente>' | 'S:<id_sede>' | 'X:<uuid>'
  id_fornitore       INT NULL,
  id_cliente         INT NULL,
  id_sede_mittente   INT NULL,
  id_ordine_fornitore INT NULL,
  numero             VARCHAR(40) NOT NULL,
  serie              VARCHAR(20) NOT NULL DEFAULT '',
  data_documento     DATE NOT NULL,
  origine            VARCHAR(12) NOT NULL DEFAULT 'manuale',
  stato              VARCHAR(14) NOT NULL DEFAULT 'acquisito',
  id_allegato        BIGINT NULL,              -- foto/PDF del cartaceo
  affidabilita_ocr   DECIMAL(5,2) NULL,
  id_utente_import   INT NOT NULL,
  creato_il          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_fornitore)        REFERENCES FORNITORE(id_fornitore),
  FOREIGN KEY (id_cliente)          REFERENCES CLIENTE(id_cliente),
  FOREIGN KEY (id_sede_mittente)    REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ordine_fornitore) REFERENCES ORDINE_FORNITORE(id_ordine_fornitore),
  FOREIGN KEY (id_utente_import)    REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_documento (tipo, ambito_emittente, numero, serie, data_documento),
  CHECK (tipo IN ('ddt_fornitore','ddt_trasferimento','documento_cliente','asn','senza_documento')),
  CHECK (origine IN ('cartaceo','pdf','ocr','virtuale','edi','csv','api','manuale')),
  CHECK (stato IN ('acquisito','verificato','parziale','riconciliato','contestato'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS RIGA_DOCUMENTO_INGRESSO (
  id_riga                BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_documento           BIGINT NOT NULL,
  numero_riga            INT NOT NULL,
  id_articolo            INT NULL,               -- NULL ammesso solo per ricezione provvisoria
  codice_esterno         VARCHAR(100),
  descrizione            VARCHAR(200) NOT NULL,
  quantita_documento     DECIMAL(10,2) NOT NULL,
  -- contatore di cache: lo aggiorna SOLO il motore di ricezione in transazione;
  -- la fonte di verità è la somma di RICEVIMENTO_RIGA non annullate.
  quantita_ricevuta      DECIMAL(10,2) NOT NULL DEFAULT 0,
  seriali_documento      TEXT,                   -- JSON array, se presenti sul DDT
  richiede_controllo     BOOLEAN NOT NULL DEFAULT TRUE,
  id_riga_ordine_fornitore INT NULL,
  id_ordine_cliente      INT NULL,               -- merce già destinata a un ordine
  FOREIGN KEY (id_documento)             REFERENCES DOCUMENTO_INGRESSO(id_documento),
  FOREIGN KEY (id_articolo)              REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_riga_ordine_fornitore) REFERENCES RIGA_ORDINE_FORNITORE(id_riga_of),
  FOREIGN KEY (id_ordine_cliente)        REFERENCES ORDINE_CLIENTE(id_ordine),
  UNIQUE KEY uq_riga_doc (id_documento, numero_riga),
  INDEX ix_riga_doc_articolo (id_articolo),
  CHECK (quantita_documento > 0),
  CHECK (quantita_ricevuta >= 0)
  -- nessun CHECK ricevuta <= documento: l'eccedenza viene registrata come
  -- ANOMALIA e bloccata dal motore, non da un vincolo che farebbe perdere l'evento.
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS CARICO_DOCUMENTO (
  id_carico      BIGINT NOT NULL,
  id_documento   BIGINT NOT NULL,
  associato_da   INT NOT NULL,
  associato_il   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_carico, id_documento),
  FOREIGN KEY (id_carico)    REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_documento) REFERENCES DOCUMENTO_INGRESSO(id_documento),
  FOREIGN KEY (associato_da) REFERENCES UTENTE(id_utente)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Una riga DDT può essere ripartita su più mezzi. Regola applicativa:
-- SUM(quantita_allocata) per riga <= quantita_documento (verifica in transazione).
CREATE TABLE IF NOT EXISTS ALLOCAZIONE_CARICO_RIGA (
  id_carico         BIGINT NOT NULL,
  id_riga           BIGINT NOT NULL,
  quantita_allocata DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (id_carico, id_riga),
  FOREIGN KEY (id_carico) REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_riga)   REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  CHECK (quantita_allocata > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- E. UNITÀ LOGISTICHE (colli e pallet) in ingresso, in uscita e interne
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS UNITA_LOGISTICA (
  id_ul            BIGINT AUTO_INCREMENT PRIMARY KEY,
  codice_interno   VARCHAR(40) NOT NULL,       -- NB-HU-000125-001
  sscc             CHAR(18) NULL,              -- GS1, con cifra di controllo verificata dall'app
  tipo             VARCHAR(12) NOT NULL DEFAULT 'collo',
  direzione        VARCHAR(10) NOT NULL,
  id_carico        BIGINT NULL,
  id_spedizione    BIGINT NULL,
  tracking         VARCHAR(100),
  stato            VARCHAR(16) NOT NULL DEFAULT 'attesa',
  id_ubicazione    BIGINT NULL,
  creato_da        INT NOT NULL,
  creato_il        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_carico)     REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_ubicazione) REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (creato_da)     REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_ul_interno (codice_interno),
  UNIQUE KEY uq_ul_sscc (sscc),
  INDEX ix_ul_carico (id_carico, stato),
  INDEX ix_ul_tracking (tracking),
  CHECK (tipo IN ('collo','pallet','contenitore')),
  CHECK (direzione IN ('ingresso','uscita','interna')),
  CHECK (stato IN ('attesa','ricevuta','in_controllo','stoccata','cross_docking',
                   'bloccata','preparata','caricata','spedita','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- id_spedizione: FK aggiunta dopo la creazione di SPEDIZIONE_USCITA (sezione I).

CREATE TABLE IF NOT EXISTS UNITA_LOGISTICA_CONTENUTO (
  id_contenuto       BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_ul              BIGINT NOT NULL,
  id_riga            BIGINT NULL,               -- riga documento ingresso
  id_articolo        INT NOT NULL,
  id_unita_prodotto  BIGINT NULL,
  quantita_attesa    DECIMAL(10,2) NOT NULL DEFAULT 1,
  quantita_ricevuta  DECIMAL(10,2) NOT NULL DEFAULT 0,
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_riga)           REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  -- corretto rispetto alla v2: lo stesso seriale può ricomparire in carichi
  -- successivi (rientro); è univoco solo dentro la stessa unità logistica.
  UNIQUE KEY uq_contenuto_unita (id_ul, id_unita_prodotto),
  CHECK (quantita_attesa > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- F. DISPOSITIVI, SCANSIONI, ALLEGATI
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS DISPOSITIVO (
  id_dispositivo   BIGINT AUTO_INCREMENT PRIMARY KEY,
  nome             VARCHAR(80) NOT NULL,
  tipo             VARCHAR(20) NOT NULL,
  id_sede          INT NULL,
  profilo_scanner  TEXT NOT NULL,              -- JSON: modalità, prefisso, suffisso, layout tastiera, separatore GS, timeout
  token_hash       VARCHAR(128) NULL,
  ultimo_contatto  DATETIME NULL,
  attivo           BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  CHECK (tipo IN ('postazione','terminale_android','smartphone','tablet'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ALLEGATO (
  id_allegato  BIGINT AUTO_INCREMENT PRIMARY KEY,
  entita       VARCHAR(40) NOT NULL,           -- 'ANOMALIA', 'DOCUMENTO_INGRESSO', 'UNITA_PRODOTTO'...
  id_entita    BIGINT NOT NULL,
  percorso     VARCHAR(255) NOT NULL,
  mime         VARCHAR(80) NOT NULL,
  sha256       CHAR(64) NOT NULL,
  dimensione   BIGINT NOT NULL,
  caricato_da  INT NOT NULL,
  caricato_il  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (caricato_da) REFERENCES UTENTE(id_utente),
  INDEX ix_allegato_entita (entita, id_entita)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Registro immutabile e idempotente di ogni lettura, in qualsiasi contesto.
CREATE TABLE IF NOT EXISTS EVENTO_SCANSIONE (
  id_evento            BIGINT AUTO_INCREMENT PRIMARY KEY,
  chiave_idempotenza   CHAR(36) NOT NULL,      -- UUID generato dal client, anche offline
  contesto             VARCHAR(16) NOT NULL,
  id_carico            BIGINT NULL,
  id_sessione_inv      BIGINT NULL,
  id_lista_prelievo    BIGINT NULL,
  codice_letto         VARCHAR(200) NOT NULL,
  simbologia           VARCHAR(30) NULL,
  dati_gs1             TEXT NULL,              -- JSON degli AI interpretati: 00, 01, 10, 21...
  esito                VARCHAR(20) NOT NULL,
  id_utente            INT NOT NULL,
  id_dispositivo       BIGINT NULL,
  origine              VARCHAR(14) NOT NULL,
  letto_il_client      DATETIME NOT NULL,
  ricevuto_il_server   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dettaglio            TEXT,
  FOREIGN KEY (id_carico)      REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_utente)      REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_dispositivo) REFERENCES DISPOSITIVO(id_dispositivo),
  UNIQUE KEY uq_scan_idem (chiave_idempotenza),
  INDEX ix_scan_carico (id_carico, ricevuto_il_server),
  INDEX ix_scan_codice (codice_letto),
  CHECK (contesto IN ('ricezione','controllo','stoccaggio','prelievo','imballo','spedizione',
                      'inventario','trasferimento','rientro','consultazione')),
  CHECK (esito IN ('automatico','assistito','non_identificato','duplicato','eccedenza',
                   'bloccato','errore','consultazione')),
  CHECK (origine IN ('ui','api','mcp','offline_sync','import'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- FK di id_sessione_inv e id_lista_prelievo aggiunte in fondo (tabelle create dopo).

-- ---------------------------------------------------------------------
-- G. REGISTRO MOVIMENTI (immutabile) E SALDI (proiezione)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS MOVIMENTO_STOCK (
  id_movimento        BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo                VARCHAR(16) NOT NULL,
  id_articolo         INT NOT NULL,
  id_unita_prodotto   BIGINT NULL,
  quantita            DECIMAL(10,2) NOT NULL,
  id_sede             INT NOT NULL,
  id_ubicazione_da    BIGINT NULL,
  id_ubicazione_a     BIGINT NULL,
  stato_da            VARCHAR(12) NULL,
  stato_a             VARCHAR(12) NULL,
  motivo_blocco       VARCHAR(30) NULL,
  -- Etichetta facoltativa: compare SOLO con modulo.resi=true (es. 'RESO_CLIENTE').
  -- Non cambia il tipo di movimento né le regole di giacenza.
  contesto_operativo  VARCHAR(30) NULL,
  rif_tipo            VARCHAR(30) NULL,       -- 'RICEVIMENTO_RIGA','RIGA_PRELIEVO','TRASFERIMENTO','RIGA_INVENTARIO'...
  rif_id              BIGINT NULL,
  id_carico           BIGINT NULL,
  id_movimento_stornato BIGINT NULL,          -- correzione per storno
  id_utente           INT NOT NULL,
  origine             VARCHAR(14) NOT NULL,
  chiave_idempotenza  CHAR(36) NOT NULL,
  nota                VARCHAR(255),
  registrato_il       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_articolo)           REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto)     REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_sede)               REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ubicazione_da)      REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_ubicazione_a)       REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (motivo_blocco)         REFERENCES MOTIVO_BLOCCO(codice),
  FOREIGN KEY (id_carico)             REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_movimento_stornato) REFERENCES MOVIMENTO_STOCK(id_movimento),
  FOREIGN KEY (id_utente)             REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_mov_idem (chiave_idempotenza),
  INDEX ix_mov_articolo (id_articolo, registrato_il),
  INDEX ix_mov_unita (id_unita_prodotto, registrato_il),
  INDEX ix_mov_rif (rif_tipo, rif_id),
  CHECK (tipo IN ('INBOUND','OUTBOUND','TRANSFER','STOCK_BLOCK','STOCK_RELEASE',
                  'ADJUSTMENT_IN','ADJUSTMENT_OUT')),
  CHECK (quantita > 0),
  CHECK (stato_da IS NULL OR stato_da IN ('controllo','disponibile','bloccato')),
  CHECK (stato_a  IS NULL OR stato_a  IN ('controllo','disponibile','bloccato')),
  CHECK (origine IN ('ui','api','mcp','offline_sync','import','sistema'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Coerenza tipo/campi (verificata dal motore, coperta da test):
--  INBOUND        : a_ubicazione + stato_a ('controllo' sempre, per decisione del committente)
--  OUTBOUND       : da_ubicazione + stato_da
--  TRANSFER       : da/a ubicazione, stato invariato (anche verso TRANSITO tra sedi)
--  STOCK_BLOCK    : stato_da -> 'bloccato' + motivo_blocco, stessa ubicazione o verso QUAR
--  STOCK_RELEASE  : 'controllo'|'bloccato' -> 'disponibile' (solo ruoli autorizzati)
--  ADJUSTMENT_*   : solo da inventario approvato o rettifica autorizzata con motivo

CREATE TABLE IF NOT EXISTS SALDO_STOCK (
  id_articolo   INT NOT NULL,
  id_ubicazione BIGINT NOT NULL,
  stato_stock   VARCHAR(12) NOT NULL,
  quantita      DECIMAL(12,2) NOT NULL DEFAULT 0,
  aggiornato_il DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_articolo, id_ubicazione, stato_stock),
  FOREIGN KEY (id_articolo)   REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione) REFERENCES UBICAZIONE(id_ubicazione),
  CHECK (stato_stock IN ('controllo','disponibile','bloccato')),
  CHECK (quantita >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Aggiornata nella stessa transazione del movimento. Un job notturno
-- ricalcola i saldi dal registro e apre un'anomalia se diverge.

CREATE TABLE IF NOT EXISTS RISERVA (
  id_riserva         BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_articolo        INT NOT NULL,
  id_sede            INT NOT NULL,
  id_unita_prodotto  BIGINT NULL,
  quantita           DECIMAL(10,2) NOT NULL,
  id_ordine_cliente  INT NULL,
  rif_tipo           VARCHAR(30) NULL,         -- es. 'TRASFERIMENTO', 'ASSEMBLAGGIO' (se confermato)
  rif_id             BIGINT NULL,
  stato              VARCHAR(12) NOT NULL DEFAULT 'attiva',
  creato_da          INT NOT NULL,
  creato_il          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  chiuso_il          DATETIME NULL,
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (creato_da)         REFERENCES UTENTE(id_utente),
  INDEX ix_riserva (id_articolo, id_sede, stato),
  CHECK (quantita > 0),
  CHECK (stato IN ('attiva','consumata','rilasciata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- H. RICEVIMENTO, TASK, ANOMALIE
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS RICEVIMENTO_RIGA (
  id_ricevimento     BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_carico          BIGINT NULL,              -- NULL per rientri singoli al banco
  id_riga            BIGINT NULL,
  id_ul              BIGINT NULL,
  id_articolo        INT NOT NULL,
  id_unita_prodotto  BIGINT NULL,
  quantita           DECIMAL(10,2) NOT NULL,
  id_evento          BIGINT NOT NULL,
  id_movimento       BIGINT NOT NULL,          -- l'INBOUND generato
  stato              VARCHAR(10) NOT NULL DEFAULT 'registrata',
  FOREIGN KEY (id_carico)         REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_riga)           REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_evento)         REFERENCES EVENTO_SCANSIONE(id_evento),
  FOREIGN KEY (id_movimento)      REFERENCES MOVIMENTO_STOCK(id_movimento),
  INDEX ix_ric_riga (id_riga, stato),
  CHECK (quantita > 0),
  CHECK (stato IN ('registrata','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS TASK_WMS (
  id_task              BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo                 VARCHAR(14) NOT NULL,
  stato                VARCHAR(14) NOT NULL DEFAULT 'da_fare',
  priorita             SMALLINT NOT NULL DEFAULT 50,   -- 0 = massima
  id_sede              INT NOT NULL,
  id_articolo          INT NULL,
  id_unita_prodotto    BIGINT NULL,
  id_ul                BIGINT NULL,
  quantita             DECIMAL(10,2) NULL,
  id_ubicazione_da     BIGINT NULL,
  id_ubicazione_a      BIGINT NULL,
  destinazione_suggerita VARCHAR(16) NULL,
  esito                VARCHAR(16) NULL,
  id_ordine_cliente    INT NULL,
  rif_tipo             VARCHAR(30) NULL,
  rif_id               BIGINT NULL,
  assegnato_a          INT NULL,
  creato_il            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  chiuso_da            INT NULL,
  chiuso_il            DATETIME NULL,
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
  INDEX ix_task_coda (id_sede, tipo, stato, priorita),
  INDEX ix_task_utente (assegnato_a, stato),
  CHECK (tipo IN ('controllo','smistamento','stoccaggio','prelievo','conta','trasferimento')),
  CHECK (stato IN ('da_fare','in_corso','sospeso','completato','annullato')),
  CHECK (destinazione_suggerita IS NULL OR destinazione_suggerita IN
         ('riserva_ordine','scorta','trasferimento','cross_docking','blocco')),
  CHECK (esito IS NULL OR esito IN ('conforme','non_conforme','funzionante','non_funzionante','eseguito'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ANOMALIA (
  id_anomalia         BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo                VARCHAR(40) NOT NULL,
  contesto            VARCHAR(16) NOT NULL,
  id_sede             INT NOT NULL,
  id_carico           BIGINT NULL,             -- non obbligatorio (corretto rispetto alla v2)
  id_ul               BIGINT NULL,
  id_riga             BIGINT NULL,
  id_unita_prodotto   BIGINT NULL,
  id_evento           BIGINT NULL,
  codice_letto        VARCHAR(200),
  descrizione         TEXT NOT NULL,
  stato               VARCHAR(12) NOT NULL DEFAULT 'aperta',
  id_utente           INT NOT NULL,
  id_autorizzata_da   INT NULL,
  risoluzione         TEXT,
  creata_il           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  chiusa_il           DATETIME NULL,
  FOREIGN KEY (tipo)              REFERENCES TIPO_ANOMALIA(codice),
  FOREIGN KEY (id_sede)           REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_carico)         REFERENCES CARICO_INGRESSO(id_carico),
  FOREIGN KEY (id_ul)             REFERENCES UNITA_LOGISTICA(id_ul),
  FOREIGN KEY (id_riga)           REFERENCES RIGA_DOCUMENTO_INGRESSO(id_riga),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (id_evento)         REFERENCES EVENTO_SCANSIONE(id_evento),
  FOREIGN KEY (id_utente)         REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_autorizzata_da) REFERENCES UTENTE(id_utente),
  INDEX ix_anomalia_stato (id_sede, stato, creata_il),
  CHECK (stato IN ('aperta','in_verifica','risolta','autorizzata','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- I. USCITA: PRELIEVO, DDT EMESSI DAL WMS, SPEDIZIONI, TRASFERIMENTI
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS LISTA_PRELIEVO (
  id_lista     BIGINT AUTO_INCREMENT PRIMARY KEY,
  codice       VARCHAR(24) NOT NULL,
  id_sede      INT NOT NULL,
  tipo         VARCHAR(14) NOT NULL,
  stato        VARCHAR(14) NOT NULL DEFAULT 'da_fare',
  assegnata_a  INT NULL,
  creata_da    INT NOT NULL,
  creata_il    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  chiusa_il    DATETIME NULL,
  FOREIGN KEY (id_sede)     REFERENCES SEDE(id_sede),
  FOREIGN KEY (assegnata_a) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (creata_da)   REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_lista_codice (codice),
  CHECK (tipo IN ('ordine','ondata','trasferimento')),
  CHECK (stato IN ('da_fare','in_corso','prelevata','imballata','chiusa','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS TRASFERIMENTO (
  id_trasferimento  BIGINT AUTO_INCREMENT PRIMARY KEY,
  codice            VARCHAR(24) NOT NULL,
  id_sede_da        INT NOT NULL,
  id_sede_a         INT NOT NULL,
  stato             VARCHAR(14) NOT NULL DEFAULT 'bozza',
  id_ordine_cliente INT NULL,
  creato_da         INT NOT NULL,
  creato_il         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_sede_da)        REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_sede_a)         REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (creato_da)         REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_trasf_codice (codice),
  CHECK (id_sede_da <> id_sede_a),
  CHECK (stato IN ('bozza','in_prelievo','spedito','ricevuto_parziale','ricevuto','annullato'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS RIGA_PRELIEVO (
  id_riga_prelievo    BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_lista            BIGINT NOT NULL,
  id_ordine_cliente   INT NULL,
  id_trasferimento    BIGINT NULL,
  id_articolo         INT NOT NULL,
  id_ubicazione       BIGINT NOT NULL,
  quantita_richiesta  DECIMAL(10,2) NOT NULL,
  quantita_prelevata  DECIMAL(10,2) NOT NULL DEFAULT 0,
  id_unita_prodotto   BIGINT NULL,
  sequenza            INT NOT NULL DEFAULT 0,          -- percorso ottimizzato
  stato               VARCHAR(14) NOT NULL DEFAULT 'da_fare',
  FOREIGN KEY (id_lista)          REFERENCES LISTA_PRELIEVO(id_lista),
  FOREIGN KEY (id_ordine_cliente) REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (id_trasferimento)  REFERENCES TRASFERIMENTO(id_trasferimento),
  FOREIGN KEY (id_articolo)       REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione)     REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_unita_prodotto) REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  INDEX ix_rp_lista (id_lista, sequenza),
  CHECK (quantita_richiesta > 0),
  CHECK (quantita_prelevata >= 0 AND quantita_prelevata <= quantita_richiesta),
  CHECK (stato IN ('da_fare','prelevata','mancante','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS NUMERATORE (
  codice        VARCHAR(30) NOT NULL,        -- 'DDT_USCITA'
  serie         VARCHAR(10) NOT NULL DEFAULT '',
  anno          SMALLINT NOT NULL,
  ultimo_numero INT NOT NULL DEFAULT 0,
  PRIMARY KEY (codice, serie, anno)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Assegnazione numero: SELECT ... FOR UPDATE (MySQL) / transazione IMMEDIATE (SQLite).

CREATE TABLE IF NOT EXISTS DDT_USCITA (
  id_ddt              BIGINT AUTO_INCREMENT PRIMARY KEY,
  serie               VARCHAR(10) NOT NULL DEFAULT '',
  anno                SMALLINT NOT NULL,
  numero              INT NULL,                 -- assegnato solo all'emissione
  stato               VARCHAR(10) NOT NULL DEFAULT 'bozza',
  data_documento      DATE NULL,
  ora_inizio_trasporto TIME NULL,
  causale             VARCHAR(60) NOT NULL,     -- 'Vendita', 'Trasferimento tra sedi', ...
  id_sede_mittente    INT NOT NULL,
  id_cliente          INT NULL,
  id_sede_destinataria INT NULL,
  destinatario_testo  TEXT NULL,               -- snapshot anagrafico al momento dell'emissione (JSON)
  luogo_destinazione  TEXT NOT NULL,
  trasporto_a_cura    VARCHAR(12) NOT NULL,
  id_corriere         INT NULL,
  aspetto_beni        VARCHAR(80),
  numero_colli        INT NULL,
  peso_kg             DECIMAL(10,2) NULL,
  id_trasferimento    BIGINT NULL,
  id_ordine_cliente   INT NULL,
  id_allegato_pdf     BIGINT NULL,
  emesso_da           INT NULL,
  emesso_il           DATETIME NULL,
  annullato_motivo    VARCHAR(255),
  FOREIGN KEY (id_sede_mittente)     REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_cliente)           REFERENCES CLIENTE(id_cliente),
  FOREIGN KEY (id_sede_destinataria) REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_corriere)          REFERENCES CORRIERE(id_corriere),
  FOREIGN KEY (id_trasferimento)     REFERENCES TRASFERIMENTO(id_trasferimento),
  FOREIGN KEY (id_ordine_cliente)    REFERENCES ORDINE_CLIENTE(id_ordine),
  FOREIGN KEY (id_allegato_pdf)      REFERENCES ALLEGATO(id_allegato),
  FOREIGN KEY (emesso_da)            REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_ddt_numero (serie, anno, numero),
  CHECK (stato IN ('bozza','emesso','annullato')),
  CHECK (trasporto_a_cura IN ('mittente','destinatario','vettore')),
  CHECK (stato = 'bozza' OR (numero IS NOT NULL AND data_documento IS NOT NULL)),
  CHECK (id_cliente IS NOT NULL OR id_sede_destinataria IS NOT NULL OR destinatario_testo IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Un DDT emesso non si modifica: si annulla con motivo e se ne emette uno nuovo.

CREATE TABLE IF NOT EXISTS RIGA_DDT_USCITA (
  id_riga_ddt   BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_ddt        BIGINT NOT NULL,
  numero_riga   INT NOT NULL,
  id_articolo   INT NOT NULL,
  descrizione   VARCHAR(200) NOT NULL,        -- natura e qualità dei beni
  unita_misura  VARCHAR(10) NOT NULL DEFAULT 'PZ',
  quantita      DECIMAL(10,2) NOT NULL,
  seriali       TEXT,                          -- JSON array
  FOREIGN KEY (id_ddt)      REFERENCES DDT_USCITA(id_ddt),
  FOREIGN KEY (id_articolo) REFERENCES ARTICOLO(id_articolo),
  UNIQUE KEY uq_riga_ddt (id_ddt, numero_riga),
  CHECK (quantita > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS SPEDIZIONE_USCITA (
  id_spedizione   BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_ddt          BIGINT NOT NULL,
  id_corriere     INT NULL,
  tracking        VARCHAR(100),
  link_tracking   VARCHAR(255),
  stato           VARCHAR(16) NOT NULL DEFAULT 'preparata',
  origine_stato   VARCHAR(12) NOT NULL DEFAULT 'manuale',
  aggiornato_il   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_ddt)      REFERENCES DDT_USCITA(id_ddt),
  FOREIGN KEY (id_corriere) REFERENCES CORRIERE(id_corriere),
  INDEX ix_sped_tracking (tracking),
  CHECK (stato IN ('preparata','affidata','in_transito','in_consegna','consegnata','eccezione','annullata')),
  CHECK (origine_stato IN ('manuale','api','webhook','multicarrier'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE UNITA_LOGISTICA
  ADD CONSTRAINT fk_ul_spedizione FOREIGN KEY (id_spedizione) REFERENCES SPEDIZIONE_USCITA(id_spedizione);

-- ---------------------------------------------------------------------
-- J. INVENTARIO (annuale, ciclico, a campione, per ubicazione, per articolo)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS SESSIONE_INVENTARIO (
  id_sessione        BIGINT AUTO_INCREMENT PRIMARY KEY,
  codice             VARCHAR(24) NOT NULL,
  tipo               VARCHAR(16) NOT NULL,
  id_sede            INT NOT NULL,
  conta_cieca        BOOLEAN NOT NULL DEFAULT TRUE,
  blocca_ubicazioni  BOOLEAN NOT NULL DEFAULT FALSE,
  doppia_conta       BOOLEAN NOT NULL DEFAULT FALSE,
  soglia_ricontare   DECIMAL(10,2) NULL,         -- differenza oltre cui si riconta
  stato              VARCHAR(14) NOT NULL DEFAULT 'bozza',
  data_riferimento   DATETIME NULL,              -- istante della fotografia teorica
  creata_da          INT NOT NULL,
  approvata_da       INT NULL,
  approvata_il       DATETIME NULL,
  FOREIGN KEY (id_sede)      REFERENCES SEDE(id_sede),
  FOREIGN KEY (creata_da)    REFERENCES UTENTE(id_utente),
  FOREIGN KEY (approvata_da) REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_inv_codice (codice),
  CHECK (tipo IN ('annuale','ciclico','a_campione','per_ubicazione','per_articolo')),
  CHECK (stato IN ('bozza','in_conta','da_approvare','approvata','annullata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS RIGA_INVENTARIO (
  id_riga_inv         BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_sessione         BIGINT NOT NULL,
  id_articolo         INT NOT NULL,
  id_ubicazione       BIGINT NOT NULL,
  id_unita_prodotto   BIGINT NULL,
  stato_stock         VARCHAR(12) NOT NULL DEFAULT 'disponibile',
  quantita_teorica    DECIMAL(12,2) NOT NULL,      -- non mostrata in conta cieca
  quantita_conta_1    DECIMAL(12,2) NULL,
  contata_1_da        INT NULL,
  quantita_conta_2    DECIMAL(12,2) NULL,
  contata_2_da        INT NULL,
  quantita_finale     DECIMAL(12,2) NULL,
  stato               VARCHAR(14) NOT NULL DEFAULT 'da_contare',
  id_movimento_rettifica BIGINT NULL,
  FOREIGN KEY (id_sessione)            REFERENCES SESSIONE_INVENTARIO(id_sessione),
  FOREIGN KEY (id_articolo)            REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_ubicazione)          REFERENCES UBICAZIONE(id_ubicazione),
  FOREIGN KEY (id_unita_prodotto)      REFERENCES UNITA_PRODOTTO(id_unita_prodotto),
  FOREIGN KEY (contata_1_da)           REFERENCES UTENTE(id_utente),
  FOREIGN KEY (contata_2_da)           REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_movimento_rettifica) REFERENCES MOVIMENTO_STOCK(id_movimento),
  INDEX ix_rinv (id_sessione, stato),
  CHECK (stato_stock IN ('controllo','disponibile','bloccato')),
  CHECK (stato IN ('da_contare','contata','da_ricontare','approvata','rettificata'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- K. RIORDINO AUTOMATICO (proposte, sempre approvate da una persona)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS PARAMETRO_RIORDINO (
  id_articolo          INT NOT NULL,
  id_sede              INT NOT NULL,
  scorta_minima        DECIMAL(10,2) NOT NULL DEFAULT 0,
  punto_riordino       DECIMAL(10,2) NOT NULL DEFAULT 0,
  quantita_riordino    DECIMAL(10,2) NOT NULL DEFAULT 1,
  scorta_massima       DECIMAL(10,2) NULL,
  id_fornitore_pref    INT NULL,
  lead_time_giorni     SMALLINT NULL,
  rifornimento_da_sede INT NULL,                 -- per i negozi: prima la sede centrale
  attivo               BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (id_articolo, id_sede),
  FOREIGN KEY (id_articolo)          REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)              REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_fornitore_pref)    REFERENCES FORNITORE(id_fornitore),
  FOREIGN KEY (rifornimento_da_sede) REFERENCES SEDE(id_sede)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS PROPOSTA_RIORDINO (
  id_proposta          BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_articolo          INT NOT NULL,
  id_sede              INT NOT NULL,
  tipo                 VARCHAR(14) NOT NULL,
  quantita_proposta    DECIMAL(10,2) NOT NULL,
  calcolo              TEXT NOT NULL,          -- JSON: disponibile, riservato, in arrivo, in transito, parametri
  stato                VARCHAR(12) NOT NULL DEFAULT 'proposta',
  id_ordine_fornitore  INT NULL,
  id_trasferimento     BIGINT NULL,
  decisa_da            INT NULL,
  creata_il            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_articolo)         REFERENCES ARTICOLO(id_articolo),
  FOREIGN KEY (id_sede)             REFERENCES SEDE(id_sede),
  FOREIGN KEY (id_ordine_fornitore) REFERENCES ORDINE_FORNITORE(id_ordine_fornitore),
  FOREIGN KEY (id_trasferimento)    REFERENCES TRASFERIMENTO(id_trasferimento),
  FOREIGN KEY (decisa_da)           REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('acquisto','trasferimento')),
  CHECK (quantita_proposta > 0),
  CHECK (stato IN ('proposta','approvata','scartata','eseguita'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- L. STAMPA ETICHETTE
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS STAMPANTE_ETICHETTE (
  id_stampante  BIGINT AUTO_INCREMENT PRIMARY KEY,
  nome          VARCHAR(80) NOT NULL,
  id_sede       INT NULL,
  linguaggio    VARCHAR(8) NOT NULL,
  connessione   VARCHAR(16) NOT NULL,
  indirizzo     VARCHAR(120) NULL,             -- IP/host per tcp_raw
  porta         INT NULL DEFAULT 9100,
  coda_os       VARCHAR(120) NULL,             -- nome stampante del sistema operativo
  dpi           SMALLINT NOT NULL DEFAULT 203,
  larghezza_mm  DECIMAL(6,1) NOT NULL,
  altezza_mm    DECIMAL(6,1) NOT NULL,
  attiva        BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (id_sede) REFERENCES SEDE(id_sede),
  CHECK (linguaggio IN ('ZPL','EPL','TSPL','DPL','IPL','SBPL','PDF')),
  CHECK (connessione IN ('tcp_raw','spooler_os','bridge'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS MODELLO_ETICHETTA (
  id_modello   BIGINT AUTO_INCREMENT PRIMARY KEY,
  codice       VARCHAR(40) NOT NULL,
  uso          VARCHAR(16) NOT NULL,
  linguaggio   VARCHAR(8) NOT NULL,
  larghezza_mm DECIMAL(6,1) NOT NULL,
  altezza_mm   DECIMAL(6,1) NOT NULL,
  corpo        TEXT NOT NULL,                  -- template con segnaposto {{barcode_interno}}, {{sscc}}...
  versione     INT NOT NULL DEFAULT 1,
  attivo       BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE KEY uq_modello (codice, linguaggio, versione),
  CHECK (uso IN ('prodotto','collo','pallet_sscc','ubicazione','spedizione','documento'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS LAVORO_STAMPA (
  id_lavoro     BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_stampante  BIGINT NOT NULL,
  id_modello    BIGINT NOT NULL,
  dati          TEXT NOT NULL,                 -- JSON dei valori
  copie         SMALLINT NOT NULL DEFAULT 1,
  stato         VARCHAR(10) NOT NULL DEFAULT 'in_coda',
  tentativi     SMALLINT NOT NULL DEFAULT 0,
  errore        VARCHAR(255),
  creato_da     INT NOT NULL,
  creato_il     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_stampante) REFERENCES STAMPANTE_ETICHETTE(id_stampante),
  FOREIGN KEY (id_modello)   REFERENCES MODELLO_ETICHETTA(id_modello),
  FOREIGN KEY (creato_da)    REFERENCES UTENTE(id_utente),
  CHECK (copie BETWEEN 1 AND 500),
  CHECK (stato IN ('in_coda','inviato','errore','annullato'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------
-- M. AGENTI MCP, INTEGRAZIONI, ESPORTAZIONI, AUDIT
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS TOKEN_ACCESSO (
  id_token      BIGINT AUTO_INCREMENT PRIMARY KEY,
  nome          VARCHAR(80) NOT NULL,
  tipo          VARCHAR(14) NOT NULL,
  hash_token    VARCHAR(128) NOT NULL,         -- mai il token in chiaro
  ambiti        TEXT NOT NULL,                 -- JSON: ['wms:read','wms:receive',...]
  id_utente_tecnico INT NOT NULL,              -- l'utente a cui sono attribuite le azioni
  scade_il      DATETIME NULL,
  revocato_il   DATETIME NULL,
  creato_da     INT NOT NULL,
  creato_il     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_utente_tecnico) REFERENCES UTENTE(id_utente),
  FOREIGN KEY (creato_da)         REFERENCES UTENTE(id_utente),
  UNIQUE KEY uq_token_hash (hash_token),
  CHECK (tipo IN ('agente_mcp','integrazione','dispositivo'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS CONNETTORE (
  codice     VARCHAR(40) PRIMARY KEY,          -- 'ocr','csv_import','edi_asn','corriere_brt','ecommerce_x'...
  tipo       VARCHAR(20) NOT NULL,
  attivo     BOOLEAN NOT NULL DEFAULT FALSE,   -- canali online e corrieri: spenti di default
  config     TEXT NOT NULL,                    -- JSON (segreti cifrati, mai in chiaro)
  ultimo_esito VARCHAR(255),
  aggiornato_il DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (tipo IN ('documenti','corriere','canale_online','export','altro'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS OUTBOX_EVENTO (
  id_evento    BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo         VARCHAR(60) NOT NULL,           -- 'carico.chiuso','ddt.emesso','stock.disponibile'...
  payload      TEXT NOT NULL,
  stato        VARCHAR(10) NOT NULL DEFAULT 'da_inviare',
  tentativi    SMALLINT NOT NULL DEFAULT 0,
  prossimo_tentativo DATETIME NULL,
  creato_il    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_outbox (stato, prossimo_tentativo),
  CHECK (stato IN ('da_inviare','inviato','errore','scartato'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Pacchetti inviati al commerciale esterno (preventivi, giacenze, movimenti).
CREATE TABLE IF NOT EXISTS ESPORTAZIONE (
  id_esportazione BIGINT AUTO_INCREMENT PRIMARY KEY,
  tipo            VARCHAR(16) NOT NULL,
  formato         VARCHAR(6) NOT NULL,
  riferimento     VARCHAR(60),                 -- es. numero preventivo
  destinatario    VARCHAR(160),
  id_allegato     BIGINT NOT NULL,
  creato_da       INT NOT NULL,
  creato_il       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_allegato) REFERENCES ALLEGATO(id_allegato),
  FOREIGN KEY (creato_da)   REFERENCES UTENTE(id_utente),
  CHECK (tipo IN ('preventivo','giacenze','movimenti','inventario','anomalie','kpi')),
  CHECK (formato IN ('xlsx','csv','json','pdf','xml'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS AUDIT_EVENTO (
  id_audit     BIGINT AUTO_INCREMENT PRIMARY KEY,
  attore_tipo  VARCHAR(12) NOT NULL,
  id_utente    INT NULL,
  id_token     BIGINT NULL,
  id_dispositivo BIGINT NULL,
  azione       VARCHAR(80) NOT NULL,           -- nome del comando, es. 'receive.scan'
  entita       VARCHAR(40) NULL,
  id_entita    BIGINT NULL,
  prima        TEXT NULL,                      -- JSON
  dopo         TEXT NULL,                      -- JSON
  origine      VARCHAR(14) NOT NULL,
  ip           VARCHAR(45) NULL,
  registrato_il DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (id_utente)      REFERENCES UTENTE(id_utente),
  FOREIGN KEY (id_token)       REFERENCES TOKEN_ACCESSO(id_token),
  FOREIGN KEY (id_dispositivo) REFERENCES DISPOSITIVO(id_dispositivo),
  INDEX ix_audit (entita, id_entita, registrato_il),
  CHECK (attore_tipo IN ('utente','agente_mcp','integrazione','dispositivo','sistema')),
  CHECK (origine IN ('ui','api','mcp','offline_sync','import','sistema'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Se REGISTRO_MODIFICHE esistente può ospitare questi campi, gli agenti
-- propongono la fusione dopo aver letto lo schema di base.

-- ---------------------------------------------------------------------
-- N. FK RIMANDATE
-- ---------------------------------------------------------------------
ALTER TABLE EVENTO_SCANSIONE
  ADD CONSTRAINT fk_scan_inv    FOREIGN KEY (id_sessione_inv)   REFERENCES SESSIONE_INVENTARIO(id_sessione),
  ADD CONSTRAINT fk_scan_lista  FOREIGN KEY (id_lista_prelievo) REFERENCES LISTA_PRELIEVO(id_lista);

ALTER TABLE DOCUMENTO_INGRESSO
  ADD CONSTRAINT fk_doc_allegato FOREIGN KEY (id_allegato) REFERENCES ALLEGATO(id_allegato);

-- ---------------------------------------------------------------------
-- O. VISTE
-- ---------------------------------------------------------------------
-- Disponibilità per articolo e sede: fisica = controllo + disponibile + bloccato.
-- Libera = disponibile - riservata. In transito esclusa dalla sede di arrivo.
CREATE OR REPLACE VIEW V_DISPONIBILITA AS
SELECT u.id_sede,
       s.id_articolo,
       SUM(s.quantita)                                               AS fisica,
       SUM(CASE WHEN s.stato_stock = 'controllo'   THEN s.quantita ELSE 0 END) AS in_controllo,
       SUM(CASE WHEN s.stato_stock = 'bloccato'    THEN s.quantita ELSE 0 END) AS bloccata,
       SUM(CASE WHEN s.stato_stock = 'disponibile' THEN s.quantita ELSE 0 END) AS disponibile,
       COALESCE(MAX(r.riservata), 0)                                 AS riservata,
       SUM(CASE WHEN s.stato_stock = 'disponibile' THEN s.quantita ELSE 0 END)
         - COALESCE(MAX(r.riservata), 0)                             AS libera
FROM SALDO_STOCK s
JOIN UBICAZIONE u ON u.id_ubicazione = s.id_ubicazione AND u.tipo <> 'transito'
LEFT JOIN (
  SELECT id_articolo, id_sede, SUM(quantita) AS riservata
  FROM RISERVA WHERE stato = 'attiva'
  GROUP BY id_articolo, id_sede
) r ON r.id_articolo = s.id_articolo AND r.id_sede = u.id_sede
GROUP BY u.id_sede, s.id_articolo;

CREATE OR REPLACE VIEW V_AVANZAMENTO_CARICO AS
SELECT a.id_carico,
       r.id_documento,
       SUM(a.quantita_allocata) AS prevista,
       COALESCE(SUM(rr.ricevuta), 0) AS ricevuta
FROM ALLOCAZIONE_CARICO_RIGA a
JOIN RIGA_DOCUMENTO_INGRESSO r ON r.id_riga = a.id_riga
LEFT JOIN (
  SELECT id_carico, id_riga, SUM(quantita) AS ricevuta
  FROM RICEVIMENTO_RIGA WHERE stato = 'registrata'
  GROUP BY id_carico, id_riga
) rr ON rr.id_carico = a.id_carico AND rr.id_riga = a.id_riga
GROUP BY a.id_carico, r.id_documento;

-- ---------------------------------------------------------------------
-- P. DATI DI BASE
-- ---------------------------------------------------------------------
INSERT INTO MOTIVO_BLOCCO (codice, descrizione) VALUES
 ('IN_VERIFICA','In attesa di verifica tecnica'),
 ('QUARANTENA','Quarantena'),
 ('DANNEGGIATO','Danneggiato'),
 ('NON_FUNZIONANTE','Non funzionante'),
 ('ANOMALIA','Anomalia documentale o di identificazione');

INSERT INTO TIPO_ANOMALIA (codice, descrizione, blocca_chiusura_carico, richiede_autorizzazione) VALUES
 ('MERCE_SENZA_DDT','Merce senza documento',TRUE,FALSE),
 ('DDT_SENZA_MERCE','Documento senza merce',TRUE,FALSE),
 ('ECCEDENZA','Quantità oltre il documento',TRUE,TRUE),
 ('MANCANZA','Quantità inferiore al documento',TRUE,TRUE),
 ('BARCODE_ILLEGGIBILE','Codice illeggibile',FALSE,FALSE),
 ('CODICE_NON_IDENTIFICATO','Codice non riconosciuto',TRUE,FALSE),
 ('SCANSIONE_DUPLICATA','Unità già ricevuta',FALSE,FALSE),
 ('DDT_DUPLICATO','Documento già registrato',TRUE,FALSE),
 ('DANNEGGIAMENTO','Merce danneggiata',TRUE,FALSE),
 ('ARTICOLO_IN_PIU_DDT','Articolo presente in più documenti',FALSE,FALSE),
 ('DDT_TARDIVO','Documento arrivato dopo la merce',TRUE,FALSE),
 ('PALLET_MISTO','Pallet con righe di più documenti',FALSE,FALSE),
 ('DESTINAZIONE_ERRATA','Destinazione errata',TRUE,TRUE),
 ('SERIALE_DIVERSO','Seriale diverso da quello atteso',TRUE,FALSE),
 ('UNITA_GIA_PRESENTE','Esemplare già presente in magazzino',TRUE,FALSE),
 ('CONFLITTO_SINCRONIZZAZIONE','Conflitto dopo lavoro offline',TRUE,FALSE),
 ('ALTRO','Altro',TRUE,FALSE);

INSERT INTO IMPOSTAZIONE (chiave, valore, descrizione) VALUES
 ('modulo.resi','false','Etichette e schermata dedicata ai rientri cliente'),
 ('modulo.canali_online','false','Ordini e resi da e-commerce e marketplace'),
 ('modulo.prenotazione_baie','true','Calendario degli arrivi'),
 ('modulo.riordino','true','Proposte di riordino'),
 ('ricezione.richiede_controllo','true','Tutta la merce in ingresso passa dal controllo umano'),
 ('rientro.chiedi_proprieta','true','Campo proprietà facoltativo sugli esemplari rientrati'),
 ('inventario.conta_cieca_default','true','Le quantità teoriche non sono mostrate durante la conta');

-- =====================================================================
-- BLOCCO NON ATTIVO · ASSEMBLAGGIO INTERNO
-- Per decisione del committente ogni modifica che riguarda l'assemblaggio
-- va concordata PRIMA con domande specifiche (vedere DECISIONS.md, D-13).
-- Struttura ipotetica, lasciata commentata di proposito.
-- ---------------------------------------------------------------------
-- CREATE TABLE DISTINTA_BASE (id_articolo_finito INT, id_componente INT, quantita DECIMAL(10,2), ...);
-- CREATE TABLE ORDINE_ASSEMBLAGGIO (id, id_articolo_finito, quantita, stato, id_ordine_cliente, ...);
-- Consumo componenti = OUTBOUND con rif ORDINE_ASSEMBLAGGIO;
-- prodotto finito = INBOUND in stato 'controllo' con nuovo UNITA_PRODOTTO.
-- I kit preparati da terzi arrivano come articoli finiti normali.
-- =====================================================================
