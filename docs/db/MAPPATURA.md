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
| `CLIENTE` | demo | `canale`, `codice_sdi`, `pec`, `forma_giuridica`, `settore`, `condizioni_pagamento`, `id_listino`, `id_commerciale`, `motivo_disattivazione`, `creato_da`, `modificato_*`, vincoli `ck_privato_nome`/`ck_azienda_fiscale` | `telefono`, `indirizzo`, `cap`, `citta`, `provincia` facoltativi; `stato` default `attivo` | dati solo commerciali o fiscali (fatturazione esterna, C-21); il WMS non deve rifiutare un cliente del CRM incompleto; `id_cliente` è quello del CRM e non si cancella né si cambia (trigger della migrazione 0011, T-19); `telefono`/`email` non univoci (recapiti condivisi) |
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

## Tipi del comando `UpsertMasterData` (CRM → WMS)

Il CRM invia `{ tipo, id, dati }` con il proprio id: inserimento se l'id manca, altrimenti aggiornamento (mai cancellazione: si disattiva con `attivo`/`stato`). Le righe d'ordine sono sostituite in blocco.

| Tipo API | Tabella(e) | Note |
|---|---|---|
| `sedi` | `SEDE` | |
| `articoli` | `ARTICOLO` (+ `ARTICOLO_WMS` se c'è `dati.wms`) | `codice` ed `ean` normalizzati (C-27) |
| `fornitori` | `FORNITORE` | |
| `clienti` | `CLIENTE` | |
| `corrieri` | `CORRIERE` | `codice` normalizzato |
| `ordini-clienti` | `ORDINE_CLIENTE` + `RIGA_ORDINE` (`dati.righe[]`) | riga protetta da riserve attive: `RIGHE_IN_USO` |
| `ordini-fornitori` | `ORDINE_FORNITORE` + `RIGA_ORDINE_FORNITORE` (`dati.righe[]`) | |

Un riferimento a un record non ancora inviato dà `RIFERIMENTO_MANCANTE`.

## Modello v3 (migrazioni `0002`–`0008`)

Origine: `db/schema_wms_unificato_v3.sql`, tradotto una sola volta con le regole sopra (script di traduzione usato in M0, non conservato: da qui in avanti la fonte sono le migrazioni). Nomi di tabelle, colonne, indici e vincoli sono quelli della v3.

| Migrazione | Sezioni v3 | Tabelle |
|---|---|---|
| `0002_configurazione_spazi_articoli` | A–D | `IMPOSTAZIONE`, `MOTIVO_BLOCCO`, `TIPO_ANOMALIA`, `UBICAZIONE`, `BAIA`, `ARTICOLO_WMS`, `CODICE_ARTICOLO`, `UNITA_PRODOTTO`, `PRENOTAZIONE_BAIA`, `CARICO_INGRESSO`, `DOCUMENTO_INGRESSO`, `RIGA_DOCUMENTO_INGRESSO`, `CARICO_DOCUMENTO`, `ALLOCAZIONE_CARICO_RIGA` |
| `0003_ingresso_lavoro` | E, F, H | `UNITA_LOGISTICA`, `UNITA_LOGISTICA_CONTENUTO`, `DISPOSITIVO`, `ALLEGATO`, `EVENTO_SCANSIONE`, `RICEVIMENTO_RIGA`, `TASK_WMS`, `ANOMALIA` |
| `0004_stock` | G | `MOVIMENTO_STOCK`, `SALDO_STOCK`, `RISERVA` |
| `0005_uscita_inventario_riordino` | I–K | `LISTA_PRELIEVO`, `TRASFERIMENTO`, `RIGA_PRELIEVO`, `NUMERATORE`, `DDT_USCITA`, `RIGA_DDT_USCITA`, `SPEDIZIONE_USCITA`, `SESSIONE_INVENTARIO`, `RIGA_INVENTARIO`, `PARAMETRO_RIORDINO`, `PROPOSTA_RIORDINO` |
| `0006_etichette_accessi_integrazione` | L–M | `STAMPANTE_ETICHETTE`, `MODELLO_ETICHETTA`, `LAVORO_STAMPA`, `TOKEN_ACCESSO`, `CONNETTORE`, `OUTBOX_EVENTO`, `ESPORTAZIONE`, `AUDIT_EVENTO` |
| `0007_viste` | O | `V_DISPONIBILITA`, `V_AVANZAMENTO_CARICO` (SQL invariato) |
| `0008_dati_base` | P | 5 motivi di blocco, 17 tipi di anomalia, 7 impostazioni |

Differenze puntuali rispetto alla v3:

- FK rimandate della sezione N (`UNITA_LOGISTICA.id_spedizione`, `EVENTO_SCANSIONE.id_sessione_inv`/`id_lista_prelievo`, `DOCUMENTO_INGRESSO.id_allegato`) dichiarate nella tabella.
- `SMALLINT` → `INTEGER`; `DATE`/`TIME` → `TEXT` (`YYYY-MM-DD`, `HH:MM`).
- Colonne `TEXT` commentate come JSON nella v3 (es. `DISPOSITIVO.profilo_scanner`, `AUDIT_EVENTO.prima/dopo`) ricevono anche loro `CHECK (json_valid(...))`.
- `CODICE_ARTICOLO`: l'indice univoco della v3 `(tipo, ambito, codice, id_articolo)` è mantenuto. Lo stesso codice nello stesso ambito può quindi indicare due articoli diversi: è il caso "più corrispondenze" di R-04 (scelta assistita).
- Assemblaggio (`DISTINTA_BASE`, `ORDINE_ASSEMBLAGGIO`): resta solo come commento nella v3, nessuna tabella (E-07).

## Tabelle della demo CRM sostituite dalla v3

| Demo CRM | Sostituita da | Nota per la migrazione dal CRM (M8) |
|---|---|---|
| `GIACENZA` | `SALDO_STOCK` + `V_DISPONIBILITA` | vista di compatibilità se serve al CRM |
| `MOVIMENTO` | `MOVIMENTO_STOCK` | import storico con `origine='import'` |
| `SERIALE` | `UNITA_PRODOTTO` | `barcode_interno` e seriale conservati |
| `CODICE_BARRE` | `CODICE_ARTICOLO` (+ `UNITA_PRODOTTO`, `UNITA_LOGISTICA.sscc`) | |
| `CARICO_INGRESSO`, `DOCUMENTO_INGRESSO`, `EVENTO_SCANSIONE`, `RISERVA`, `UBICAZIONE`, `TRASFERIMENTO` | omonime v3 | struttura v3 |
| `RIGA_TRASFERIMENTO` | `RIGA_PRELIEVO` + `TRASFERIMENTO` | |
| `BOLLA` | `DDT_USCITA` | |
| `STAMPANTE` | `STAMPANTE_ETICHETTE` | la demo descrive stampanti a noleggio: dato del CRM, non del WMS |
| `ASSEMBLAGGIO`, `DISTINTA` | — | escluse (E-07) |
