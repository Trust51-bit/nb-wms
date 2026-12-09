# M0 · Fondamenta · Design

Data: 2026-12-09 · Stato: in approvazione (revisione 2: solo SQLite)

## Intento

NB WMS è un'applicazione **reale**, eseguibile in locale e testabile, con tutte le funzioni della versione finale (non una demo usa e getta). Gira su **SQLite** sia sul PC del cliente sia sul server di NB Computers. M0 costruisce le fondamenta su cui poggiano tutte le milestone successive: repository, CI su tre sistemi operativi, migrazioni del modello dati e il livello di accesso ai dati.

Fonte di verità: `docs/CONTEXT.md`, con le modifiche registrate in `DECISIONS.md` (sotto). Regole d'ingaggio: `docs/PROMPT.md` §2 (E-01…E-10).

## Decisioni del committente prese durante il design

Da registrare in `DECISIONS.md` (E-01: CONTEXT.md si aggiorna solo con decisione registrata).

| ID | Decisione | Effetto |
|---|---|---|
| C-27 | **Codici in maiuscolo** (opzione C): seriali, barcode interni, EAN/GTIN, SSCC, codici articolo/fornitore, codici di ubicazione, tracking e numeri di documento si normalizzano in maiuscolo (dopo `trim`) all'acquisizione. Descrizioni, note e nomi restano testo libero. | Un'unica funzione in `packages/shared`; il dato grezzo letto resta in `EVENTO_SCANSIONE`. |
| C-28 | **Solo SQLite**, in tutte le installazioni, anche in produzione. Nessun MySQL/MariaDB e nessuna migrazione verso altri database prevista. | Sostituisce C-12 (parte database), T-02, CONTEXT §5.1 (colonna Server), §5.2 (dialetto MySQL), §5.4 (concorrenza MySQL), §14.8. Lo schema v3 resta il riferimento logico ma si realizza solo su SQLite. |
| D-03 (parziale) | Il CRM deve vedere le giacenze del WMS **in tempo reale**. | Il WMS è il proprietario dei dati di magazzino; il CRM li legge dal WMS. Il meccanismo è da definire in M1 (proposta sotto). |

Conseguenze tecniche di C-28:

- Kysely resta come costruttore di query tipizzato (non per la portabilità): un solo dialetto, `node:sqlite`.
- Niente suite di parità, niente Docker, niente container in CI.
- Concorrenza (CONTEXT §5.4): un solo processo server scrittore, transazioni `BEGIN IMMEDIATE`, `busy_timeout`, modalità WAL; blocco ottimistico su `UNITA_PRODOTTO.versione`.
- Produzione: il server NB Computers esegue lo stesso eseguibile in modalità servizio con il file SQLite su disco locale (mai su cartella di rete). Backup con l'API di backup di SQLite (CONTEXT §13.3).

Proposta per il tempo reale verso il CRM (da confermare in M1, non blocca M0): API REST di lettura (`/api/giacenze`, `/api/disponibilita`) più notifica immediata a ogni movimento tramite `OUTBOX_EVENTO` verso un webhook del CRM. Il CRM **non** apre direttamente il file SQLite: un secondo processo che scrive o tiene lock lunghi metterebbe a rischio il motore.

## Obiettivi

1. Repository `nb-wms` (git, GitHub privato su `Trust51-bit`, creato da Claude con `gh`) con la struttura di CONTEXT §5.3.
2. Monorepo con npm workspaces, TypeScript strict, Vitest, linter.
3. `packages/db`:
   - dialect Kysely per `node:sqlite` (Node 26 LTS), testato;
   - migrazioni Kysely del modello dati: anagrafiche minime + nucleo v3, applicate all'avvio, con transazione per migrazione;
   - apertura del database con le impostazioni giuste (WAL, `foreign_keys=ON`, `busy_timeout`, `BEGIN IMMEDIATE` per le scritture);
   - dati di base (`MOTIVO_BLOCCO`, `TIPO_ANOMALIA`, `IMPOSTAZIONE`).
4. `packages/shared`: funzione di normalizzazione dei codici (C-27) con test.
5. `packages/domain`, `packages/devices`, `packages/mcp`, `apps/server`, `apps/web`, `apps/desktop`: vuoti ma compilabili, con un test di fumo.
6. CI GitHub Actions verde su Linux, macOS e Windows.
7. Documenti: `docs/PIANO.md`, `docs/CHANGELOG.md`, `DECISIONS.md` aggiornato (C-27, C-28, D-03 parziale, T-04 schema, dipendenze), `docs/db/MAPPATURA.md`, report di fine M0 (modello PROMPT §5).

## Non obiettivi (M0)

- Nessun comando di dominio, nessuna regola R-xx (da M1).
- Nessuna interfaccia utente reale, nessun server HTTP oltre al fumo.
- Nessun collegamento con il CRM (M1+ per il tempo reale, M8 per l'import dei dati esistenti).
- Nessuna funzione di assemblaggio o distinta (E-07, D-13).

## Anti-obiettivi

- Codice che scrive su SQLite fuori dal livello `packages/db` (nessun `DatabaseSync` sparso).
- Dipendenze aggiunte senza motivazione in DECISIONS.md (E-04).
- Addon nativi.
- Uso di funzioni SQLite che non esistono nella versione incorporata in Node 26 (SQLite 3.54.1).

## Vincoli

- Node 26 LTS (26.15.0, installato con fnm accanto al Node 24 di sistema); `engines` e `.node-version` nel repo. Verificato: `node:sqlite` si apre senza avvisi né flag.
- Lo schema v3 (`db/schema_wms_unificato_v3.sql`) è scritto in dialetto MySQL: le migrazioni lo traducono nel builder Kysely per SQLite (tipi, `CHECK`, autoincremento, viste). Il file v3 resta in `db/` come riferimento storico.

## Modello dati (scelta tecnica T-04)

Il committente ha delegato la scelta.

1. **Lo schema v3 è l'unico modello dati del magazzino** (C-05). Le tabelle di magazzino dello schema incorporato nella demo CRM (`docs/riferimenti/NB_Computers_CRM_Demo.html`: `GIACENZA`, `MOVIMENTO`, `SERIALE`, `CODICE_BARRE`, `CARICO_INGRESSO`, `DOCUMENTO_INGRESSO`, `EVENTO_SCANSIONE`, `RISERVA`, `UBICAZIONE`, `TRASFERIMENTO`, `RIGA_TRASFERIMENTO`, `BOLLA`, `STAMPANTE`) sono **sostituite** dalle tabelle v3 corrispondenti.
2. **Anagrafiche minime** con nomi e colonne della demo CRM, il riferimento più vicino al CRM reale. Verificato: le chiavi esterne della v3 (`SEDE.id_sede`, `UTENTE.id_utente`, `ARTICOLO.id_articolo`, `FORNITORE.id_fornitore`, `CLIENTE.id_cliente`, `ORDINE_CLIENTE.id_ordine`, `ORDINE_FORNITORE.id_ordine_fornitore`, `RIGA_ORDINE_FORNITORE.id_riga_of`) coincidono già. Tabelle:
   - `RUOLO`, `SEDE`, `UTENTE` (con `password_hash`, `tentativi_falliti`, `bloccato_fino`);
   - `ARTICOLO`, `FORNITORE`, `CLIENTE`, `CORRIERE` (assente nella demo: definita qui, minima);
   - `ORDINE_CLIENTE`, `RIGA_ORDINE`, `ORDINE_FORNITORE`, `RIGA_ORDINE_FORNITORE`.
   Solo le colonne utili al magazzino; tolti i riferimenti a tabelle solo commerciali (`PREVENTIVO`, `LISTINO`, commerciale): per esempio `ORDINE_CLIENTE.id_preventivo` diventa facoltativo e senza chiave esterna. Il valore di stato `in_assemblaggio` resta ammesso ma nessuna funzione lo usa (E-07).
3. **Esclusi**: assemblaggio e distinte (`ASSEMBLAGGIO`, `DISTINTA`, blocco commentato v3) e tabelle solo commerciali (preventivi, trattative, telefonate, listini, canoni, consensi, appuntamenti, comunicazioni).
4. `docs/db/MAPPATURA.md` elenca tabella per tabella: origine (v3 / demo CRM / nuova), differenze di tipo, colonne tolte o aggiunte.

## Approcci considerati

**Database** (decisione C-28)
- *Solo SQLite* (scelto dal committente): un solo motore da testare, backup come copia di file, nessuna infrastruttura; adeguato ai volumi di CONTEXT §4 con un solo processo scrittore.
- *SQLite + MySQL/MariaDB* (CONTEXT originale): permetteva al CRM di condividere il database, ma richiedeva parità su tre motori per tutto il progetto.

**Gestione dei pacchetti**
- *npm workspaces* (scelto): già installato, nessuno strumento in più.
- *pnpm*: più rigoroso, ma uno strumento in più su runner e PC del committente.

**Migrazioni**
- *Kysely migrator in TypeScript* (scelto): migrazioni versionate, registrate in tabella, applicate all'avvio.
- *File SQL grezzi*: più semplici da leggere, ma senza tipi e con un piccolo motore di migrazione da scrivere comunque.

**Adattatore `node:sqlite`**
- *Dialect scritto nel repo* (scelto, salvo che la verifica trovi un pacchetto maturo): circa 150 righe sul modello del `SqliteDialect` di Kysely, con driver su `DatabaseSync`; nessuna dipendenza esterna.
- *Pacchetto esistente*: si adotta solo se licenza, manutenzione e test sono migliori.
- *`better-sqlite3`*: addon nativo, vietato senza decisione (E-04); fallback documentato.

## Struttura del repository

Come CONTEXT §5.3: `apps/{server,web,desktop}`, `packages/{domain,db,shared,devices,mcp}`, `installer/`, `docs/`, `e2e/`, `db/` (schema di riferimento). File di base: `package.json` (workspaces), `tsconfig.base.json`, configurazione Vitest, `.github/workflows/ci.yml`, `.gitignore`, `.node-version`.

## Test di M0

- Le migrazioni si applicano su database vuoto; una seconda esecuzione non cambia niente.
- Elenco atteso di tabelle, viste e indici univoci presenti (confrontato con `MAPPATURA.md`).
- `CHECK`, `UNIQUE` e chiavi esterne rifiutano dati non validi (un caso per tipo di vincolo, sulle tabelle principali).
- Dati di base presenti.
- Le viste `V_DISPONIBILITA` e `V_AVANZAMENTO_CARICO` restituiscono il risultato atteso su un piccolo insieme di dati di test.
- Il dialect: query, parametri, transazioni, rollback, `BEGIN IMMEDIATE`, errore di vincolo propagato con messaggio chiaro.
- Normalizzazione dei codici (C-27): spazi, minuscole, caratteri GS1 (il separatore GS non va toccato), stringhe vuote.

## CI

GitHub Actions, matrice `ubuntu-latest`, `macos-latest`, `windows-latest` con Node 26: install, typecheck, lint, test.

## Cosa resta a chi costruisce

- Scelta del linter (ESLint flat config o Biome), motivata in DECISIONS.md.
- Traduzione dei tipi MySQL della v3 (`DECIMAL`, `DATETIME`, `JSON`, `BOOLEAN`) in SQLite, scritta in `MAPPATURA.md`.
- Nome e forma dei pacchetti workspace (`@nbwms/db`, ecc.).

## Uscita verificabile

Pipeline verde su Linux, macOS e Windows; migrazioni e test del dialect verdi; report M0 consegnato.
