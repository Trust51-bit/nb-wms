import type { Kysely } from 'kysely';
import { NOW, runDdl } from './ddl.js';

// Master data. Names and columns follow the CRM demo schema
// (docs/riferimenti/NB_Computers_CRM_Demo.html), reduced to what the WMS uses.
// See docs/db/MAPPATURA.md.
const DDL = `
CREATE TABLE RUOLO (
  id_ruolo INTEGER PRIMARY KEY,
  codice   TEXT NOT NULL UNIQUE,
  nome     TEXT NOT NULL
);

CREATE TABLE SEDE (
  id_sede   INTEGER PRIMARY KEY,
  nome      TEXT NOT NULL,
  tipo      TEXT NOT NULL CHECK (tipo IN ('centrale','locale')),
  indirizzo TEXT
);

CREATE TABLE UTENTE (
  id_utente         INTEGER PRIMARY KEY,
  nome              TEXT NOT NULL,
  cognome           TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT NOT NULL,
  id_ruolo          INTEGER NOT NULL REFERENCES RUOLO(id_ruolo),
  id_sede           INTEGER REFERENCES SEDE(id_sede),
  attivo            INTEGER NOT NULL DEFAULT 1 CHECK (attivo IN (0,1)),
  tentativi_falliti INTEGER NOT NULL DEFAULT 0 CHECK (tentativi_falliti >= 0),
  bloccato_fino     TEXT
);

CREATE TABLE FORNITORE (
  id_fornitore    INTEGER PRIMARY KEY,
  ragione_sociale TEXT NOT NULL,
  partita_iva     TEXT,
  telefono        TEXT,
  email           TEXT,
  referente       TEXT,
  attivo          INTEGER NOT NULL DEFAULT 1 CHECK (attivo IN (0,1))
);

CREATE TABLE ARTICOLO (
  id_articolo            INTEGER PRIMARY KEY,
  codice                 TEXT NOT NULL UNIQUE,
  descrizione            TEXT NOT NULL,
  tipo                   TEXT NOT NULL DEFAULT 'finito'
                         CHECK (tipo IN ('finito','componente','semilavorato','configurabile','servizio','canone','noleggio')),
  categoria              TEXT,
  costo                  REAL NOT NULL DEFAULT 0 CHECK (costo >= 0),
  aliquota_iva           REAL NOT NULL DEFAULT 22,
  id_fornitore_preferito INTEGER REFERENCES FORNITORE(id_fornitore),
  ean                    TEXT,
  serializzato           INTEGER NOT NULL DEFAULT 0 CHECK (serializzato IN (0,1)),
  attivo                 INTEGER NOT NULL DEFAULT 1 CHECK (attivo IN (0,1))
);

CREATE TABLE CLIENTE (
  id_cliente      INTEGER PRIMARY KEY,
  tipo            TEXT NOT NULL CHECK (tipo IN ('privato','azienda')),
  nome            TEXT,
  cognome         TEXT,
  ragione_sociale TEXT NOT NULL,
  telefono        TEXT,
  email           TEXT,
  indirizzo       TEXT,
  cap             TEXT CHECK (cap IS NULL OR length(cap) = 5),
  citta           TEXT,
  provincia       TEXT CHECK (provincia IS NULL OR length(provincia) = 2),
  partita_iva     TEXT UNIQUE,
  codice_fiscale  TEXT,
  stato           TEXT NOT NULL DEFAULT 'attivo'
                  CHECK (stato IN ('da_validare','da_completare','attivo','disattivato')),
  creato_il       TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE CORRIERE (
  id_corriere  INTEGER PRIMARY KEY,
  codice       TEXT NOT NULL UNIQUE,
  nome         TEXT NOT NULL,
  url_tracking TEXT,
  attivo       INTEGER NOT NULL DEFAULT 1 CHECK (attivo IN (0,1))
);

CREATE TABLE ORDINE_CLIENTE (
  id_ordine      INTEGER PRIMARY KEY,
  codice         TEXT NOT NULL UNIQUE,
  id_preventivo  INTEGER,
  id_cliente     INTEGER NOT NULL REFERENCES CLIENTE(id_cliente),
  id_sede_lavoro INTEGER NOT NULL REFERENCES SEDE(id_sede),
  stato          TEXT NOT NULL DEFAULT 'confermato'
                 CHECK (stato IN ('confermato','in_approvvigionamento','in_assemblaggio','pronto','spedito','consegnato','annullato')),
  data_ordine    TEXT NOT NULL DEFAULT ${NOW},
  data_promessa  TEXT
);

CREATE TABLE RIGA_ORDINE (
  id_riga_ordine INTEGER PRIMARY KEY,
  id_ordine      INTEGER NOT NULL REFERENCES ORDINE_CLIENTE(id_ordine),
  id_articolo    INTEGER REFERENCES ARTICOLO(id_articolo),
  tipo_riga      TEXT NOT NULL DEFAULT 'articolo',
  descrizione    TEXT NOT NULL,
  quantita       REAL NOT NULL CHECK (quantita > 0)
);

CREATE TABLE ORDINE_FORNITORE (
  id_ordine_fornitore INTEGER PRIMARY KEY,
  codice              TEXT NOT NULL UNIQUE,
  id_fornitore        INTEGER NOT NULL REFERENCES FORNITORE(id_fornitore),
  id_ordine           INTEGER REFERENCES ORDINE_CLIENTE(id_ordine),
  id_sede_consegna    INTEGER NOT NULL REFERENCES SEDE(id_sede),
  id_utente           INTEGER REFERENCES UTENTE(id_utente),
  stato               TEXT NOT NULL DEFAULT 'bozza'
                      CHECK (stato IN ('bozza','inviato','confermato','ricezione_parziale','ricevuto','annullato')),
  arrivo_promesso     TEXT,
  creato_il           TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE RIGA_ORDINE_FORNITORE (
  id_riga_of          INTEGER PRIMARY KEY,
  id_ordine_fornitore INTEGER NOT NULL REFERENCES ORDINE_FORNITORE(id_ordine_fornitore),
  id_articolo         INTEGER NOT NULL REFERENCES ARTICOLO(id_articolo),
  quantita            REAL NOT NULL CHECK (quantita > 0),
  prezzo_acquisto     REAL
);

CREATE INDEX ix_utente_ruolo ON UTENTE(id_ruolo);
CREATE INDEX ix_ordine_cliente_cliente ON ORDINE_CLIENTE(id_cliente);
CREATE INDEX ix_riga_ordine_ordine ON RIGA_ORDINE(id_ordine);
CREATE INDEX ix_ordine_fornitore_fornitore ON ORDINE_FORNITORE(id_fornitore);
CREATE INDEX ix_riga_of_ordine ON RIGA_ORDINE_FORNITORE(id_ordine_fornitore);

INSERT INTO RUOLO (codice, nome) VALUES
  ('amministratore', 'Amministratore'),
  ('tecnico_magazzino', 'Tecnico di magazzino'),
  ('logistica', 'Logistica'),
  ('consultazione', 'Consultazione');
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
