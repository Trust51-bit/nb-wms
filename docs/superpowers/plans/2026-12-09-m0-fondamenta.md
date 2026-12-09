# M0 · Fondamenta · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Repository `nb-wms` con monorepo TypeScript, accesso SQLite tramite Kysely su `node:sqlite`, migrazioni del modello dati unificato (anagrafiche + v3) e CI verde su Linux, macOS e Windows.

**Architecture:** npm workspaces secondo CONTEXT §5.3. `packages/db` è l'unico punto che tocca SQLite: un adattatore sottile rende `DatabaseSync` compatibile con il `SqliteDialect` di Kysely e forza `BEGIN IMMEDIATE`; le migrazioni sono file TypeScript eseguiti dal `Migrator` di Kysely che contengono DDL SQLite. I tipi Kysely si generano dal database migrato con uno script interno.

**Tech Stack:** Node 26.15 LTS, TypeScript 6 (strict), Kysely 0.29, Vitest 4, Biome 2 (lint+format), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-09-m0-fondamenta-design.md` (con `docs/CONTEXT.md`, `docs/PROMPT.md` §2, `db/schema_wms_unificato_v3.sql`).

## Global Constraints

- Node `>=26.15 <27`; `.node-version` = `26.15.0`. Nessun addon nativo. Ogni dipendenza motivata in `docs/DECISIONS.md` (E-04).
- Solo SQLite (C-28). Nessun riferimento a MySQL/MariaDB nel codice.
- Codici normalizzati in maiuscolo dopo `trim` (C-27), testo libero intatto.
- Codice e commenti tecnici in inglese; messaggi per l'utente, documenti e report in italiano (E-08). Nomi di tabelle e colonne come nello schema (MAIUSCOLO per tabelle, snake_case per colonne).
- Tutte le date nel DB: TEXT ISO 8601 UTC con millisecondi, default `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`.
- Nessuna funzione di assemblaggio o distinta (E-07).
- Commit: formato `<type>: <descrizione>`, con riga `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Parametri JS non supportati da `node:sqlite` (`boolean`, `Date`, `undefined`): l'adattatore converte `true/false`→`1/0`, `Date`→ISO UTC, e rifiuta `undefined` con un errore chiaro invece di un crash oscuro. Test nel Task 3.
2. Percorso del database con spazi e accenti (`Application Support`, `%APPDATA%\NB WMS`, `Società`): apertura e migrazione funzionano. Test nel Task 3.
3. Database creato da una versione più recente dell'app (migrazione sconosciuta nel registro): l'avvio si rifiuta con messaggio italiano chiaro, senza toccare i dati. Test nel Task 5.
4. Migrazione che fallisce a metà: il database resta allo stato precedente (transazione per migrazione). Test nel Task 5.
5. Violazione di vincolo (FK, UNIQUE, CHECK): l'errore propagato porta il codice SQLite (`SQLITE_CONSTRAINT_*`) e il messaggio originale. Test nel Task 3.

---

## File Structure

```
nb-wms/
  package.json                 workspaces, script: build, typecheck, lint, test
  tsconfig.base.json           strict, NodeNext, target ES2024
  tsconfig.json                project references a tutti i pacchetti
  biome.json
  vitest.config.ts             projects = packages/* e apps/*
  .node-version  .gitignore
  .github/workflows/ci.yml
  packages/shared/src/{index.ts,codes.ts}            normalizeCode (C-27)
  packages/db/src/
    index.ts                   export pubblici
    sqlite-adapter.ts          DatabaseSync -> SqliteDatabase di Kysely, conversione parametri
    dialect.ts                 NodeSqliteDialect (BEGIN IMMEDIATE)
    open.ts                    openDatabase(path) -> Kysely<DB>, pragma
    migrate.ts                 migrateToLatest(db) con provider statico
    errors.ts                  DbError, MigrationError (messaggi italiani)
    migrations/
      0001_anagrafiche.ts
      0002_configurazione_spazi_articoli.ts   (v3 §A–D)
      0003_ingresso_lavoro.ts                 (v3 §E–F, H)
      0004_stock.ts                           (v3 §G)
      0005_uscita_inventario_riordino.ts      (v3 §I–K)
      0006_etichette_accessi_integrazione.ts  (v3 §L–M)
      0007_viste.ts
      0008_dati_base.ts
      index.ts                 mappa ordinata nome -> Migration
    schema.generated.ts        interfaccia DB generata
  packages/db/scripts/gen-types.ts
  packages/{domain,devices,mcp}/src/index.ts + test di fumo
  apps/{server,web,desktop}/src/index.ts + test di fumo
  docs/{PIANO.md,CHANGELOG.md,DECISIONS.md,db/MAPPATURA.md,report/M0.md}
```

Ogni pacchetto: `package.json` (`"type":"module"`, nome `@nbwms/<nome>`), `tsconfig.json`, `src/`, `test/`.

---

### Task 1: Scheletro del monorepo e CI

**Files:** tutti i file di base sopra; pacchetti vuoti con `src/index.ts` che esporta `export const PACKAGE = '@nbwms/<nome>'` e `test/smoke.test.ts`; `.github/workflows/ci.yml`; `docs/PIANO.md`, `docs/CHANGELOG.md`.

**Interfaces:**
- Produces: script root `npm run typecheck`, `npm run lint`, `npm test`; alias workspace `@nbwms/*`.

- [ ] **Step 1:** Scrivi `test/smoke.test.ts` in ogni pacchetto: `expect(PACKAGE).toBe('@nbwms/<nome>')`.
- [ ] **Step 2:** `npm test` → FAIL (moduli mancanti).
- [ ] **Step 3:** Crea `package.json` root (`private`, `workspaces: ["packages/*","apps/*"]`, `engines.node`), `tsconfig.base.json`, Biome, Vitest `projects`, i pacchetti, `.gitignore` (`node_modules`, `dist`, `*.sqlite*`, `coverage`). Dev dependency: `typescript`, `vitest`, `@vitest/coverage-v8`, `@biomejs/biome`, `@types/node`.
- [ ] **Step 4:** `npm install && npm run typecheck && npm run lint && npm test` → tutto verde (8 test di fumo).
- [ ] **Step 5:** CI: matrice `ubuntu-latest, macos-latest, windows-latest`, `actions/setup-node` con `node-version-file: .node-version`, `npm ci`, typecheck, lint, test.
- [ ] **Step 6:** `docs/PIANO.md` (attività M0, ruolo, dipendenze, test, decisioni coinvolte — PROMPT §1 punto 2) e `docs/CHANGELOG.md`.
- [ ] **Step 7:** Commit `chore: scaffold monorepo and CI`; `gh repo create Trust51-bit/nb-wms --private --source . --push`; `gh run watch` → verde sui tre sistemi.

### Task 2: Normalizzazione dei codici (C-27)

**Files:** Create `packages/shared/src/codes.ts`; Test `packages/shared/test/codes.test.ts`.

**Interfaces:**
- Produces: `normalizeCode(raw: string): string` e `class InvalidCodeError extends Error` (exported from `@nbwms/shared`).

- [ ] **Step 1: Test** (`describe('C-27 normalizeCode')`):
  - `normalizeCode('  sn-abc123 ')` → `'SN-ABC123'`
  - `normalizeCode('nb0000123')` → `'NB0000123'`
  - separatore GS preservato: `normalizeCode('01abc\u001d21x')` → `'01ABC\u001d21X'`
  - `ß` non viene espanso: `normalizeCode('aß')` → `'Aß'` (maiuscolo carattere per carattere solo se la lunghezza non cambia)
  - caratteri di controllo diversi da GS (`\r`, `\n`, `\t`) rimossi alle estremità e rifiutati in mezzo: `normalizeCode('a\tb')` lancia `InvalidCodeError`
  - `normalizeCode('   ')` e `normalizeCode('')` lanciano `InvalidCodeError` con messaggio `'Codice vuoto'`
- [ ] **Step 2:** `npx vitest run packages/shared` → FAIL.
- [ ] **Step 3:** Implementa: trim di spazi e controlli; rifiuto di controlli interni tranne `\u001d`; maiuscolo con `toLocaleUpperCase('it-IT')` applicato per carattere, mantenendo il carattere originale se il maiuscolo ne cambia la lunghezza.
- [ ] **Step 4:** Test → PASS.
- [ ] **Step 5:** Commit `feat(shared): normalize codes to uppercase (C-27)`.

### Task 3: Adattatore `node:sqlite` per Kysely e apertura del database

**Files:** Create `packages/db/src/{sqlite-adapter.ts,dialect.ts,open.ts,errors.ts,index.ts}`; Test `packages/db/test/{adapter.test.ts,open.test.ts}`.

**Interfaces:**
- Consumes: `kysely` (`SqliteDialect`, `SqliteDriver`, `SqliteDatabase`, `Kysely`, `CompiledQuery`).
- Produces:
  - `createSqliteDatabase(db: DatabaseSync): SqliteDatabase` — adattatore.
  - `class NodeSqliteDialect extends SqliteDialect` — costruttore `{ database: DatabaseSync }`; il suo driver estende `SqliteDriver` e in `beginTransaction` esegue `begin immediate`.
  - `openDatabase(path: string, opts?: { readonly?: boolean }): { db: Kysely<DB>; raw: DatabaseSync; close(): Promise<void> }` — pragma: `journal_mode=WAL` (non per `:memory:`), `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`.
  - `class DbError extends Error { code: string }` — `code` è il codice SQLite esteso (`SQLITE_CONSTRAINT_FOREIGNKEY`, …).

Note: `StatementSync` di `node:sqlite` riceve i parametri come argomenti separati (spread), non come array; `reader` = `stmt.columns().length > 0`; `run()` restituisce `{changes, lastInsertRowid}`. Kysely deve sempre ricevere `BigInt` → `number` solo se sicuro: imposta `setReadBigInts(false)`.

- [ ] **Step 1: Test** `adapter.test.ts` (DB `:memory:` con tabella `t(id INTEGER PRIMARY KEY, a TEXT, b INTEGER)`):
  - insert + select via Kysely restituisce le righe; `insertId` corretto.
  - parametri `true`/`false` salvati come `1`/`0`; `new Date('2026-12-09T10:00:00Z')` salvato come `'2026-12-09T10:00:00.000Z'`.
  - parametro `undefined` → `DbError` con messaggio che contiene `'undefined'`.
  - transazione con eccezione → rollback (0 righe); transazione riuscita → commit.
  - il driver esegue `BEGIN IMMEDIATE` (spia su `exec`/`prepare` o verifica con seconda connessione che il lock di scrittura è preso all'inizio).
  - violazione di `UNIQUE` → `DbError` con `code === 'SQLITE_CONSTRAINT_UNIQUE'`; violazione FK → `'SQLITE_CONSTRAINT_FOREIGNKEY'`; violazione CHECK → `'SQLITE_CONSTRAINT_CHECK'`.
- [ ] **Step 2: Test** `open.test.ts`:
  - apre un file in una cartella temporanea chiamata `NB WMS/Società àè` e restituisce `foreign_keys = 1`, `journal_mode = 'wal'`, `busy_timeout = 5000`.
  - `close()` libera il file (rinomina riuscita anche su Windows).
- [ ] **Step 3:** `npx vitest run packages/db` → FAIL.
- [ ] **Step 4:** Implementa adattatore, dialect, `openDatabase`, `DbError` (mappa `err.errstr`/`err.code` di `node:sqlite` nel codice esteso). Aggiungi `kysely` come dipendenza di `@nbwms/db`.
- [ ] **Step 5:** Test → PASS.
- [ ] **Step 6:** Commit `feat(db): kysely adapter for node:sqlite with immediate transactions`.

### Task 4: Migrazione 0001 · Anagrafiche minime

**Files:** Create `packages/db/src/migrations/{0001_anagrafiche.ts,index.ts}`, `packages/db/src/migrate.ts`; Test `packages/db/test/migrations/anagrafiche.test.ts`; Create `docs/db/MAPPATURA.md`.

**Interfaces:**
- Produces:
  - `migrations: Record<string, Migration>` (chiavi = nomi file senza estensione, ordinate).
  - `migrateToLatest(db: Kysely<any>, list?: Record<string, Migration>): Promise<{ applied: string[] }>` — usa `Migrator` con provider statico; tabelle di registro `kysely_migration` / `kysely_migration_lock`; ogni migrazione in transazione.
  - `class MigrationError extends Error` — messaggio italiano.

Tabelle (colonne della demo CRM, ridotte; tipi SQLite: `INTEGER`, `TEXT`, `REAL`; booleani `INTEGER NOT NULL DEFAULT 1 CHECK (x IN (0,1))`):
- `RUOLO(id_ruolo PK, codice UNIQUE, nome)`, dati: `amministratore`, `tecnico_magazzino`, `logistica`, `consultazione` (CONTEXT §5.6).
- `SEDE(id_sede PK, nome, tipo CHECK IN ('centrale','locale'), indirizzo)`.
- `UTENTE(id_utente PK, nome, cognome, email UNIQUE, password_hash, id_ruolo FK, id_sede FK, attivo, tentativi_falliti DEFAULT 0, bloccato_fino TEXT)`.
- `FORNITORE(id_fornitore PK, ragione_sociale, partita_iva, telefono, email, referente, attivo)`.
- `ARTICOLO(id_articolo PK, codice UNIQUE, descrizione, tipo CHECK come demo, categoria, costo REAL DEFAULT 0, aliquota_iva REAL DEFAULT 22, id_fornitore_preferito FK, ean, serializzato, attivo)`.
- `CLIENTE`: colonne della demo tranne `id_listino`, `id_commerciale`; `telefono`, `indirizzo`, `cap`, `citta`, `provincia` facoltativi (il WMS non deve rifiutare un cliente del CRM incompleto); `CHECK` di lunghezza solo se non NULL.
- `CORRIERE(id_corriere PK, nome, codice UNIQUE, url_tracking, attivo)` — nuova.
- `ORDINE_CLIENTE`: come demo con `id_preventivo` facoltativo senza FK, più `data_promessa TEXT` (serve al KPI "evasione puntuale", CONTEXT §11).
- `RIGA_ORDINE`, `ORDINE_FORNITORE`, `RIGA_ORDINE_FORNITORE`: come demo (`quantita` REAL, `quantita_ricevuta` resta solo come cache informativa del CRM; la fonte per il WMS è `RICEVIMENTO_RIGA`).

- [ ] **Step 1: Test:** dopo `migrateToLatest` su DB vuoto: le 11 tabelle esistono (`sqlite_master`); i 4 ruoli sono presenti; `UTENTE` con email duplicata → `SQLITE_CONSTRAINT_UNIQUE`; `SEDE.tipo='magazzino'` → `SQLITE_CONSTRAINT_CHECK`; `UTENTE.id_ruolo=999` → `SQLITE_CONSTRAINT_FOREIGNKEY`; seconda chiamata → `applied = []`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementa migrazione (DDL con `sql\`...\`.execute(db)`), `migrate.ts`, `index.ts`. Scrivi in `MAPPATURA.md` la sezione "Anagrafiche": tabella per tabella, origine demo CRM, colonne tolte/aggiunte e perché.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(db): migration 0001 master data`.

### Task 5: Migrazioni 0002–0008 · Nucleo v3, viste, dati di base

**Files:** Create `packages/db/src/migrations/0002…0008`; Modify `migrations/index.ts`; Test `packages/db/test/migrations/{v3.test.ts,views.test.ts,safety.test.ts}`; Modify `docs/db/MAPPATURA.md`.

**Interfaces:**
- Consumes: `migrateToLatest`, `migrations` (Task 4).
- Produces: schema completo; costante `EXPECTED_TABLES: readonly string[]` esportata da `packages/db/src/migrations/index.ts` (44 tabelle v3 + 11 anagrafiche) e `EXPECTED_VIEWS = ['V_DISPONIBILITA','V_AVANZAMENTO_CARICO']`.

Regole di traduzione v3 → SQLite (da riportare in `MAPPATURA.md`):
- `BIGINT/INT AUTO_INCREMENT PRIMARY KEY` → `INTEGER PRIMARY KEY` (senza `AUTOINCREMENT`: le righe non si cancellano).
- `INT`/`BIGINT` → `INTEGER`; `VARCHAR(n)`/`CHAR(n)`/`TEXT` → `TEXT` (lunghezze validate da Zod in M1, non dal DB).
- `DECIMAL(p,s)` → `REAL`. I comandi di dominio arrotondano e scrivono valori assoluti (M1); annotalo in MAPPATURA e DECISIONS come T-05.
- `BOOLEAN` → `INTEGER` + `CHECK (col IN (0,1))`; `TRUE/FALSE` nei default → `1/0`.
- `JSON` → `TEXT` + `CHECK (col IS NULL OR json_valid(col))`.
- `DATETIME`/`TIMESTAMP` → `TEXT`, default `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`.
- `INDEX`/`UNIQUE KEY` dentro la tabella → `CREATE INDEX` / `CREATE UNIQUE INDEX` separati con lo stesso nome.
- FK "aggiunte in fondo" con `ALTER TABLE` → dichiarate inline (SQLite controlla le FK alla scrittura, l'ordine di creazione non conta).
- `CREATE OR REPLACE VIEW` → `CREATE VIEW`; funzioni MySQL nelle viste tradotte (`IFNULL`→`COALESCE`, `NOW()`→`strftime(...)`, `GREATEST`→`MAX`).
- `ENGINE`, `CHARSET`, `COMMENT` → rimossi. Collation: predefinita `BINARY` (coerente con C-27).
- Ogni riferimento a `ASSEMBLAGGIO`/`DISTINTA` resta commentato.

- [ ] **Step 1: Test** `v3.test.ts`:
  - tabelle presenti = `EXPECTED_TABLES` esatto (né più né meno, esclusi `sqlite_%` e `kysely_%`); viste = `EXPECTED_VIEWS`.
  - `PRAGMA foreign_key_check` vuoto dopo i dati di base.
  - `MOVIMENTO_STOCK.tipo='RESO'` → CHECK; `quantita=0` → CHECK; `chiave_idempotenza` duplicata → UNIQUE.
  - `SALDO_STOCK.quantita=-1` → CHECK.
  - `CODICE_ARTICOLO`: stesso `codice` con ambiti diversi ammesso, stesso codice e stesso ambito rifiutato (CONTEXT §14.5).
  - `UNITA_LOGISTICA_CONTENUTO`: lo stesso `id_unita_prodotto` in due UL diverse ammesso (CONTEXT §14.1).
  - `MOTIVO_BLOCCO` ha 5 righe, `TIPO_ANOMALIA` 17, `IMPOSTAZIONE` 7 con `modulo.resi='false'`.
  - colonne JSON rifiutano testo non valido.
- [ ] **Step 2: Test** `views.test.ts`: con 1 sede, 1 ubicazione, 1 articolo, saldi `disponibile=10`, `controllo=3`, riserva attiva 4 → `V_DISPONIBILITA` dà disponibile 10, in controllo 3, riservata 4, vendibile 6 (nomi colonne come nella v3). Un carico con una riga prevista 5 e un `RICEVIMENTO_RIGA` da 2 → `V_AVANZAMENTO_CARICO` dà ricevuto 2 su 5.
- [ ] **Step 3: Test** `safety.test.ts`:
  - migrazione finta che crea una tabella e poi fallisce: dopo l'errore la tabella non esiste e il registro non la contiene; viene lanciato `MigrationError`.
  - registro che contiene `9999_futura` sconosciuta: `migrateToLatest` lancia `MigrationError` con messaggio `'Il database è stato creato da una versione più recente di NB WMS'` e nessuna tabella viene modificata.
- [ ] **Step 4:** FAIL.
- [ ] **Step 5:** Implementa 0002–0008 traducendo `db/schema_wms_unificato_v3.sql` sezione per sezione; aggiorna `MAPPATURA.md` con le sezioni v3 e l'elenco tabelle sostituite della demo CRM.
- [ ] **Step 6:** `npm test` → PASS.
- [ ] **Step 7:** Commit `feat(db): migrations 0002-0008 unified data model v3`.

### Task 6: Tipi Kysely generati

**Files:** Create `packages/db/scripts/gen-types.ts`, `packages/db/src/schema.generated.ts`; Test `packages/db/test/types.test.ts`; Modify `packages/db/package.json` (script `gen:types`).

**Interfaces:**
- Consumes: `openDatabase`, `migrateToLatest`, `migrations`.
- Produces: `export interface DB { [TABLE]: TableRow }` in `schema.generated.ts`; `openDatabase` restituisce `Kysely<DB>`. Funzione `generateTypes(raw: DatabaseSync): string`.

Mappatura: `INTEGER`→`number`, `REAL`→`number`, `TEXT`→`string`; colonne nullable → `T | null`; colonne con default o `INTEGER PRIMARY KEY` → `Generated<T>`; viste incluse (solo lettura). Ordine alfabetico, output deterministico, intestazione `// Generato da scripts/gen-types.ts: non modificare`.

- [ ] **Step 1: Test:** `generateTypes` su DB migrato in memoria === contenuto di `schema.generated.ts` (fallisce se qualcuno cambia una migrazione senza rigenerare); un test di tipo (`expectTypeOf`) che `DB['MOVIMENTO_STOCK']['tipo']` è `string` e `DB['UTENTE']['bloccato_fino']` è `string | null`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementa script (via `PRAGMA table_xinfo`), esegui `npm run gen:types -w @nbwms/db`.
- [ ] **Step 4:** PASS; `npm run typecheck` verde.
- [ ] **Step 5:** Commit `feat(db): generated kysely types`.

### Task 7: Decisioni, report e chiusura M0

**Files:** Modify `docs/DECISIONS.md`, `docs/CHANGELOG.md`, `docs/PIANO.md`; Create `docs/report/M0.md`.

- [ ] **Step 1:** `DECISIONS.md`: aggiungi C-27, C-28 (con elenco delle sezioni di CONTEXT superate), D-03 parziale (tempo reale, meccanismo in M1), T-04 (modello dati), T-05 (DECIMAL→REAL con arrotondamento nel dominio), dipendenze E-04 (kysely, typescript, vitest, @vitest/coverage-v8, @biomejs/biome, @types/node: scopo, licenza, alternative). Segna D-04 come non più bloccante per M1.
- [ ] **Step 2:** `npm test -- --coverage` → copertura `packages/db` e `packages/shared` ≥ 80%.
- [ ] **Step 3:** Push e `gh run watch` → verde su Linux, macOS, Windows.
- [ ] **Step 4:** `docs/report/M0.md` con il modello PROMPT §5 (fatto e testato / non testato / simulato / non fatto, decisioni ricevute e aperte, rischi, prossima milestone M1).
- [ ] **Step 5:** Commit `docs: M0 report and decisions`, push.
