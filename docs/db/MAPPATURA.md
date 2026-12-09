# Mappatura del modello dati

Come le tabelle effettive (migrazioni in `packages/db/src/migrations/`) derivano dalle due fonti:

- **v3**: `db/schema_wms_unificato_v3.sql` (dialetto MySQL, riferimento logico);
- **demo CRM**: schema incorporato in `docs/riferimenti/NB_Computers_CRM_Demo.html`.

Database: solo SQLite (C-28). Decisione di modello: T-04 in `docs/DECISIONS.md`.

## Anagrafiche (migrazione `0001_anagrafiche`)

Origine: demo CRM, ridotta a ciò che usa il magazzino. Le chiavi primarie coincidono con quelle che la v3 referenzia.

| Tabella | Origine | Colonne tolte (rispetto alla demo) | Colonne aggiunte o cambiate | Perché |
|---|---|---|---|---|
| `RUOLO` | demo | — | dati: 4 ruoli di CONTEXT §5.6 | ruoli del WMS |
| `SEDE` | demo | — | — | — |
| `UTENTE` | demo | — | `attivo`, `tentativi_falliti` con `CHECK` | blocco dopo N tentativi (§5.6) |
| `FORNITORE` | demo | — | — | — |
| `ARTICOLO` | demo | — | `tipo` con default `finito`; `costo >= 0` | l'estensione di magazzino è `ARTICOLO_WMS` (v3) |
| `CLIENTE` | demo | `canale`, `codice_sdi`, `pec`, `forma_giuridica`, `settore`, `condizioni_pagamento`, `id_listino`, `id_commerciale`, `motivo_disattivazione`, `creato_da`, `modificato_*`, vincoli `ck_privato_nome`/`ck_azienda_fiscale` | `telefono`, `indirizzo`, `cap`, `citta`, `provincia` facoltativi; `stato` default `attivo` | dati solo commerciali o fiscali (fatturazione esterna, C-21); il WMS non deve rifiutare un cliente del CRM incompleto |
| `CORRIERE` | **nuova** | — | `codice`, `nome`, `url_tracking`, `attivo` | assente nella demo; serve a DDT e spedizioni |
| `ORDINE_CLIENTE` | demo | — | `id_preventivo` facoltativo e senza FK; stato `annullato`; `data_promessa` | `PREVENTIVO` è fuori perimetro; `data_promessa` serve al KPI "evasione puntuale" (§11) |
| `RIGA_ORDINE` | demo | `data_attivazione` | `tipo_riga` default `articolo` | canoni fuori perimetro |
| `ORDINE_FORNITORE` | demo | `canale_invio`, `data_richiesta` | — | dati di invio gestiti dal CRM |
| `RIGA_ORDINE_FORNITORE` | demo | `quantita_ricevuta` | `quantita` REAL | la fonte del ricevuto è `RICEVIMENTO_RIGA` (CONTEXT §14.2) |

## Regole di traduzione generali

| MySQL (v3) | SQLite | Nota |
|---|---|---|
| `INT/BIGINT AUTO_INCREMENT PRIMARY KEY` | `INTEGER PRIMARY KEY` | senza `AUTOINCREMENT`: le righe non si cancellano |
| `INT`, `BIGINT` | `INTEGER` | |
| `VARCHAR(n)`, `CHAR(n)`, `TEXT` | `TEXT` | lunghezze validate dagli schemi Zod (M1) |
| `DECIMAL(p,s)` | `REAL` | T-05: il dominio arrotonda e scrive valori assoluti |
| `BOOLEAN` | `INTEGER` + `CHECK (x IN (0,1))` | |
| `JSON` | `TEXT` + `CHECK (x IS NULL OR json_valid(x))` | |
| `DATETIME`, `TIMESTAMP` | `TEXT` ISO 8601 UTC con millisecondi | default `strftime('%Y-%m-%dT%H:%M:%fZ','now')` |
| `INDEX`/`UNIQUE KEY` nella tabella | `CREATE [UNIQUE] INDEX` separato, stesso nome | |
| FK aggiunte con `ALTER TABLE` | FK dichiarate nella tabella | SQLite controlla le FK alla scrittura |
| `ENGINE`, `CHARSET`, `COMMENT` | rimossi | collation `BINARY` predefinita, coerente con C-27 |
