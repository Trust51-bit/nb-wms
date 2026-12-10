# M1 · Registro, saldi, riserve, ubicazioni, audit, CRM · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Motore dei comandi di dominio con registro immutabile, saldi, riserve, ubicazioni e audit; API REST per il CRM (anagrafiche in ingresso, giacenze in lettura) e avvisi firmati in tempo reale tramite outbox.

**Architecture:** `packages/shared` contiene schemi Zod, codici d'errore, permessi. `packages/domain` contiene regole pure e comandi che ricevono una transazione Kysely; il modulo `ledger` è l'unico scrittore di `MOVIMENTO_STOCK`/`SALDO_STOCK`/stato esemplari. `apps/server` espone Fastify (`/api/v1`), CLI `nbwms`, worker outbox e job notturno.

**Tech Stack:** Node 26.15, TypeScript 6, Kysely 0.29 su `node:sqlite` (dialect M0), Zod 4.6, Fastify 5.12, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-09-m1-registro-saldi-crm-design.md` (con `docs/CONTEXT.md` §5.4, §5.6, §7, §10 e `docs/DECISIONS.md`).

## Global Constraints

- Ogni scrittura di dati passa da `executeCommand` (CONTEXT §5.4); solo `packages/domain/src/ledger/` scrive `MOVIMENTO_STOCK`, `SALDO_STOCK` e i campi di posizione/stato di `UNITA_PRODOTTO`.
- Saldi scritti come valore assoluto arrotondato a 3 decimali (`roundQty`), mai `quantita = quantita + ?` (T-05). Tolleranza di confronto 0,0005.
- Codici (ubicazioni, articoli) normalizzati con `normalizeCode` (C-27).
- Causali solo generiche (C-01). Stati: `controllo`, `disponibile`, `bloccato`.
- Messaggi per l'utente in italiano; codice e commenti in inglese (E-08).
- Nuove dipendenze: solo `fastify` 5 e `zod` 4, motivate in DECISIONS (E-04).
- Nessun segreto in DB, log o repository (E-06). Token salvati come SHA-256.
- Test che coprono una regola citano l'identificativo nel nome (`R-21 …`, `C-29 …`).
- Commit `<type>: <descrizione>` + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Due richieste con la stessa chiave di idempotenza ma comandi o input diversi: la seconda riceve `CHIAVE_IDEMPOTENZA_RIUSATA`, non l'esito della prima. Test nel Task 3.
2. Avviso al CRM per un comando poi annullato (errore dopo l'accodamento): nessun evento resta in coda. Test nel Task 3.
3. Token scaduto o revocato, header `Authorization` malformato, `Origin` estraneo: 401/403 con formato errore uniforme, mai 500. Test nel Task 7.
4. CSV di ubicazioni con BOM, righe vuote finali, fine riga CRLF (file salvati da Excel su Windows): import riuscito. Test nel Task 5.
5. CRM che risponde lentamente (oltre il timeout) o con redirect: l'invio conta come fallito e si ritenta; il worker non resta appeso. Test nel Task 8.

---

## File Structure

```
packages/shared/src/
  errors.ts          DomainError, ERROR_CODES (codice → messaggio italiano)
  envelope.ts        ApiOk / ApiError types
  actor.ts           Actor, Origin, CommandContext types
  permissions.ts     ROLES, SCOPES, COMMAND_PERMISSIONS, canExecute()
  quantity.ts        roundQty(), QTY_TOLERANCE
  schemas/           Zod schemas per comando e anagrafica
packages/db/src/migrations/0009_comandi_outbox_sistema.ts
packages/domain/src/
  ledger/rules.ts    regole pure: validateTransition(), computeBalances()
  ledger/write.ts    applyMovements(trx, ctx, movements) – unico scrittore
  engine.ts          defineCommand(), executeCommand()
  outbox.ts          enqueueStockChanged(trx, pairs)
  anomalies.ts       openAnomaly(trx, ...)
  commands/stock.ts  MoveStock, BlockStock, ReleaseStock, AdjustAuthorized, ReverseMovement
  commands/reservations.ts  Reserve, ReleaseReservation
  commands/locations.ts     CreateLocation, UpdateLocation, GenerateLocations, ImportLocationsCsv
  commands/master-data.ts   UpsertMasterData
  jobs/reconcile.ts  reconcileBalances()
apps/server/src/
  app.ts             buildApp(deps) Fastify
  auth.ts            token hash/verify, Origin check
  routes/*.ts        read, commands, master-data, openapi
  outbox-worker.ts   OutboxWorker
  config.ts          loadConfig()
  cli.ts             nbwms serve | token crea|revoca|elenco | verifica-saldi
docs/api/CRM.md
```

---

### Task 1: Migrazione 0009 e fondamenta condivise

**Files:** Create `packages/db/src/migrations/0009_comandi_outbox_sistema.ts`; Modify `migrations/index.ts`, `schema.generated.ts` (rigenerato); Create `packages/shared/src/{errors,envelope,actor,permissions,quantity}.ts`; Test `packages/db/test/migrations/m0009.test.ts`, `packages/shared/test/{permissions,quantity,errors}.test.ts`.

**Interfaces:**
- Produces (db): tabella `COMANDO_ESEGUITO(chiave_idempotenza TEXT PK, comando TEXT NOT NULL, impronta_input TEXT NOT NULL, esito TEXT NOT NULL CHECK json_valid, id_utente INTEGER NOT NULL FK, creato_il)`; colonne `OUTBOX_EVENTO.destinazione TEXT NOT NULL DEFAULT 'crm'`, `ultimo_errore TEXT`, `inviato_il TEXT`; indice `ix_outbox_stato(stato, prossimo_tentativo)`; `TIPO_ANOMALIA` + `SALDO_DIVERGENTE`(0,1), `AVVISO_CRM_NON_CONSEGNATO`(0,0), `RISERVA_SCOPERTA`(0,0); `UTENTE` tecnico `sistema` (email `sistema@nbwms.local`, `password_hash='!'`, ruolo `amministratore`, `attivo=1`); costante `SYSTEM_USER_EMAIL`.
- Produces (shared):
  - `class DomainError extends Error { code: ErrorCode; fields?: Record<string,string>; details?: unknown }`; `ERROR_CODES` con almeno: `ERRORE_VALIDAZIONE`, `NON_AUTORIZZATO`, `NON_AUTENTICATO`, `CHIAVE_IDEMPOTENZA_RIUSATA`, `SALDO_INSUFFICIENTE`, `RISERVA_OLTRE_DISPONIBILE`, `RISERVA_NON_ATTIVA`, `UBICAZIONE_BLOCCATA`, `UBICAZIONE_NON_ATTIVA`, `TRANSIZIONE_NON_AMMESSA`, `ESEMPLARE_RICHIESTO`, `ESEMPLARE_NON_TROVATO`, `CONFLITTO_VERSIONE`, `GIA_STORNATO`, `STORNO_DI_STORNO`, `RIFERIMENTO_MANCANTE`, `NON_TROVATO`, `RIGHE_IN_USO`, `IMPORT_NON_VALIDO`.
  - `type Actor = { kind: 'utente'|'integrazione'|'sistema'; userId: number; role?: Role; tokenId?: number; scopes?: readonly Scope[] }`; `type Origin = 'ui'|'api'|'mcp'|'offline_sync'|'import'|'sistema'`.
  - `ROLES`, `SCOPES` (CONTEXT §10 + `wms:anagrafiche`), `COMMAND_PERMISSIONS: Record<CommandName, { roles: Role[]; scope: Scope }>` come da spec §Precisazioni 6, `canExecute(actor, command): boolean` (sistema sempre sì).
  - `roundQty(n: number): number` (3 decimali), `QTY_TOLERANCE = 0.0005`.
  - `type ApiOk<T> = { ok: true; dati: T }`, `type ApiError = { ok: false; errore: { codice; messaggio; campi? } }`.

- [ ] **Step 1: Test** `m0009.test.ts`: tabella e colonne presenti; i 3 tipi di anomalia presenti (20 totali); utente `sistema` presente con ruolo amministratore; `COMANDO_ESEGUITO` con `esito` non JSON → `SQLITE_CONSTRAINT_CHECK`. `permissions.test.ts`: `tecnico_magazzino` può `MoveStock`, non `AdjustAuthorized`; `consultazione` nessun comando; token con solo `wms:read` non può `Reserve`; token con `wms:anagrafiche` può `UpsertMasterData`; `sistema` può tutto. `quantity.test.ts`: `roundQty(0.1+0.2) === 0.3`, `roundQty(1.23456) === 1.235`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementa; `npm run gen:types -w @nbwms/db`; aggiorna `EXPECTED_TABLES`.
- [ ] **Step 4:** PASS (intera suite, incluso il test dei tipi generati).
- [ ] **Step 5:** Commit `feat: migration 0009 and shared domain foundations`.

### Task 2: Ledger (unico scrittore di movimenti e saldi)

**Files:** Create `packages/domain/src/ledger/{rules.ts,write.ts}`; Test `packages/domain/test/ledger/{rules.test.ts,write.test.ts}`; helper di test `packages/domain/test/fixtures.ts` (DB in memoria migrato + sede, ubicazioni, articoli a quantità e seriale, utente tecnico).

**Interfaces:**
- Produces:
  - `type MovementInput = { tipo: Causale; idArticolo: number; idUnitaProdotto?: number; quantita: number; idUbicazioneDa?: number; idUbicazioneA?: number; statoDa?: Stato; statoA?: Stato; motivoBlocco?: string; idMovimentoStornato?: number; rifTipo?: string; rifId?: number; nota?: string }`.
  - `validateTransition(m: MovementInput): void` — lancia `TRANSIZIONE_NON_AMMESSA` secondo la tabella dei commenti v3 su `MOVIMENTO_STOCK`: INBOUND (a + statoA='controllo'), OUTBOUND (da + statoDa), TRANSFER (da≠a, stato invariato), STOCK_BLOCK (statoDa→'bloccato' + motivo), STOCK_RELEASE ('controllo'|'bloccato'→'disponibile'), ADJUSTMENT_IN (a + statoA), ADJUSTMENT_OUT (da + statoDa).
  - `applyMovements(trx: Transaction<DB>, ctx: { actor: Actor; origin: Origin; idempotencyKey: string }, movements: MovementInput[]): Promise<{ movementIds: number[]; touched: Array<{ idArticolo: number; idSede: number }> }>` — per ogni movimento: id sede dall'ubicazione (R-19); ubicazione attiva e non bloccata; saldo letto, calcolato con `roundQty`, scritto assoluto; R-21 → `SALDO_INSUFFICIENTE`; serializzati: `idUnitaProdotto` obbligatorio (`ESEMPLARE_RICHIESTO`), quantità 1, esemplare nell'ubicazione/stato di partenza, aggiornamento `id_ubicazione`, `id_sede`, `stato_stock`, `motivo_blocco`, `versione = versione + 1 WHERE versione = ?` (0 righe → `CONFLITTO_VERSIONE`); chiave movimento `${idempotencyKey}#${n}`.

- [ ] **Step 1: Test** `rules.test.ts`: una riga per causale ammessa e una per transizione vietata (es. TRANSFER con cambio stato, STOCK_RELEASE da 'disponibile').
- [ ] **Step 2: Test** `write.test.ts`: `R-20 movements are append-only and balances follow them`; `R-21 rejects a movement that would make a balance negative` (nessuna riga scritta); `R-19 the movement site is the site of the location`; `R-23 transfer within a site keeps the state`; `T-05 writes rounded absolute balances (0.1 + 0.2 → 0.3)`; `serial: requires the unit and updates its location and version`; `serial: stale version → CONFLITTO_VERSIONE`; `locked location → UBICAZIONE_BLOCCATA`; chiavi movimento `k#1`, `k#2` per due movimenti.
- [ ] **Step 3: Test** `packages/domain/test/ledger/single-writer.test.ts`: scansiona i `.ts` di `packages/*/src` e `apps/*/src`; ogni occorrenza di `'SALDO_STOCK'` o `'MOVIMENTO_STOCK'` in `insertInto`/`updateTable`/`deleteFrom` fuori da `packages/domain/src/ledger/` fa fallire il test (R-20).
- [ ] **Step 4:** FAIL. **Step 5:** Implementa (dipendenze `@nbwms/db`, `@nbwms/shared`, `kysely`). **Step 6:** PASS. **Step 7:** Commit `feat(domain): ledger as single writer of movements and balances`.

### Task 3: Motore dei comandi, audit, outbox, idempotenza

**Files:** Create `packages/domain/src/{engine.ts,outbox.ts,anomalies.ts}`; Test `packages/domain/test/engine.test.ts`.

**Interfaces:**
- Consumes: `applyMovements` (Task 2), `canExecute`, `DomainError` (Task 1).
- Produces:
  - `type CommandContext = { db: Kysely<DB>; actor: Actor; origin: Origin; idempotencyKey: string; ip?: string; onCommitted?: () => void }`.
  - `defineCommand<I, O>(def: { name: CommandName; schema: z.ZodType<I>; run: (trx: Transaction<DB>, input: I, ctx: CommandContext) => Promise<{ result: O; audit: { entita?: string; idEntita?: number; prima?: unknown; dopo?: unknown }; touched?: StockPair[] }> }): CommandDef<I, O>`.
  - `executeCommand<I, O>(ctx: CommandContext, def: CommandDef<I, O>, rawInput: unknown): Promise<O>` — passi della spec §"Forma di un comando"; `impronta_input` = SHA-256 di `JSON.stringify` canonico dell'input validato; stessa chiave + stessa impronta + stesso comando → esito salvato; altrimenti `CHIAVE_IDEMPOTENZA_RIUSATA`; `touched` → `enqueueStockChanged` dentro la transazione; dopo il commit chiama `ctx.onCommitted`.
  - `enqueueStockChanged(trx, pairs: StockPair[]): Promise<void>` — un evento `stock.cambiato` per coppia distinta, payload `{ id_articolo, id_sede, fisica, in_controllo, bloccata, disponibile, riservata, libera, aggiornato_il }` (valori 0 se assenti dalla vista); `sequenza` = id evento aggiunto all'invio.
  - `openAnomaly(trx, a: { tipo: string; contesto: string; idSede: number; descrizione: string; idUtente: number; idUnitaProdotto?: number }): Promise<number>`.

- [ ] **Step 1: Test** `engine.test.ts` con un comando di prova che fa un ADJUSTMENT_IN:
  - `R-36 same key and input returns the stored result without new movements`;
  - `R-36 same key with different input → CHIAVE_IDEMPOTENZA_RIUSATA` (Review Focus 1);
  - `R-38 every command writes an AUDIT_EVENTO with actor, origin and before/after`;
  - `invalid input → ERRORE_VALIDAZIONE with Italian field messages, nothing written`;
  - `unauthorized role → NON_AUTORIZZATO, nothing written`;
  - `outbox: one stock.cambiato per touched pair with final V_DISPONIBILITA values`;
  - `outbox: a command failing after enqueue leaves no event` (Review Focus 2);
  - `R-37 two concurrent commands on the last unit: first wins, second gets SALDO_INSUFFICIENTE`;
  - `onCommitted is called once after commit, never after rollback`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementa. **Step 4:** PASS. **Step 5:** Commit `feat(domain): command engine with idempotency, audit and outbox`.

### Task 4: Comandi di giacenza e riserve

**Files:** Create `packages/domain/src/commands/{stock.ts,reservations.ts}`, schemi in `packages/shared/src/schemas/stock.ts`; Test `packages/domain/test/commands/{stock.test.ts,reservations.test.ts}`.

**Interfaces:**
- Consumes: `defineCommand`, `applyMovements`, `openAnomaly`.
- Produces comandi esportati da `@nbwms/domain`: `MoveStock`, `BlockStock`, `ReleaseStock`, `AdjustAuthorized`, `ReverseMovement`, `Reserve`, `ReleaseReservation`; helper `checkUncoveredReservations(trx, pairs, idUtente)` che apre `RISERVA_SCOPERTA` (C-29).
- Input (Zod, campi snake_case come l'API): `MoveStock { id_articolo, id_unita_prodotto?, quantita, id_ubicazione_da, id_ubicazione_a, stato }`; `BlockStock { id_articolo, id_unita_prodotto?, quantita, id_ubicazione, stato_da, motivo_blocco, nota (min 3) }`; `ReleaseStock { id_articolo, id_unita_prodotto?, quantita, id_ubicazione, stato_da }`; `AdjustAuthorized { tipo: 'ADJUSTMENT_IN'|'ADJUSTMENT_OUT', id_articolo, id_unita_prodotto?, quantita, id_ubicazione, stato, motivo (min 3) }`; `ReverseMovement { id_movimento, motivo (min 3) }`; `Reserve { id_articolo, id_sede, quantita, id_unita_prodotto?, id_ordine_cliente?, rif_tipo?, rif_id? }`; `ReleaseReservation { id_riserva, motivo? }`.

- [ ] **Step 1: Test** `stock.test.ts`: move (R-23), block con nota obbligatoria (min 3 caratteri), release, adjust IN/OUT solo amministratore, `ReverseMovement` (storno totale; `GIA_STORNATO` al secondo; `STORNO_DI_STORNO`; `SALDO_INSUFFICIENTE` se la merce non c'è più; solo amministratore); `C-29 blocking reserved stock succeeds and opens RISERVA_SCOPERTA with the order`; `C-29 adjust OUT below reserved opens RISERVA_SCOPERTA`.
- [ ] **Step 2: Test** `reservations.test.ts`: `R-22 reserve only from free available stock of the same site`; `R-22 reservation beyond free → RISERVA_OLTRE_DISPONIBILE`; `R-22 two concurrent reservations for the last free unit: one wins`; `release → rilasciata`; `release twice → RISERVA_NON_ATTIVA`; riserva su esemplare inesistente → `ESEMPLARE_NON_TROVATO`.
- [ ] **Step 3:** FAIL. **Step 4:** Implementa. **Step 5:** PASS. **Step 6:** Commit `feat(domain): stock and reservation commands`.

### Task 5: Comandi sulle ubicazioni

**Files:** Create `packages/domain/src/commands/locations.ts`, schemi `packages/shared/src/schemas/locations.ts`; Test `packages/domain/test/commands/locations.test.ts`.

**Interfaces:**
- Produces: `CreateLocation { id_sede, codice, descrizione, tipo, zona?, corsia?, scaffale?, livello?, posizione? }`; `UpdateLocation { id_ubicazione, descrizione?, tipo?, attiva?, bloccata? }` (il codice non cambia); `GenerateLocations { id_sede, tipo, zona, corsie: string[], scaffali: {da,a}, livelli: string[], posizioni: string[] }` → codice `ZONA-CORSIA-SCAFFALE(2 cifre)-LIVELLO-POSIZIONE`, max 2.000 (`IMPORT_NON_VALIDO` oltre), già esistenti saltate e riportate; `ImportLocationsCsv { id_sede, csv: string }` con intestazione `codice;descrizione;tipo;zona;corsia;scaffale;livello;posizione`.

- [ ] **Step 1: Test**: creazione con codice normalizzato (`' a-01 '` → `'A-01'`); doppione → errore leggibile; generatore 2 corsie × 2 scaffali × 2 livelli × 1 posizione = 8 codici attesi, seconda esecuzione 0 nuove + 8 saltate; generatore oltre 2.000 rifiutato; CSV valido; CSV con BOM, CRLF e riga vuota finale (Review Focus 4); CSV con tipo errato alla riga 3 → `IMPORT_NON_VALIDO` con `campi: { riga_3: ... }` e nessuna ubicazione creata; ubicazione disattivata non accetta movimenti (`UBICAZIONE_NON_ATTIVA`).
- [ ] **Step 2:** FAIL. **Step 3:** Implementa. **Step 4:** PASS. **Step 5:** Commit `feat(domain): location commands, generator and CSV import`.

### Task 6: Anagrafiche dal CRM e verifica notturna dei saldi

**Files:** Create `packages/domain/src/commands/master-data.ts`, `packages/domain/src/jobs/reconcile.ts`, schemi `packages/shared/src/schemas/master-data.ts`; Test `packages/domain/test/commands/master-data.test.ts`, `packages/domain/test/jobs/reconcile.test.ts`; Modify `docs/db/MAPPATURA.md` (tipo API → tabella).

**Interfaces:**
- Produces:
  - `UpsertMasterData` con input `{ tipo: MasterDataType; id: number; dati: ... }`, `MasterDataType = 'sedi'|'articoli'|'fornitori'|'clienti'|'corrieri'|'ordini-clienti'|'ordini-fornitori'`; esito `{ creato: boolean }`. Articoli: `dati.wms?` → `ARTICOLO_WMS`. Ordini: `dati.righe[]` con `id` del CRM, sostituite in blocco; righe usate da riserve → `RIGHE_IN_USO`. FK mancante → `RIFERIMENTO_MANCANTE` con `campi`. Codici normalizzati (C-27).
  - `reconcileBalances(db: Kysely<DB>, now?: Date): Promise<{ checked: number; divergent: Array<{ idArticolo; idUbicazione; stato; saldo; atteso }> }>` — ricalcola dal registro, apre `SALDO_DIVERGENTE` per ciascuna (utente `sistema`), non corregge.

- [ ] **Step 1: Test** master data: crea e aggiorna con stesso id; disattivazione; ordine prima del cliente → `RIFERIMENTO_MANCANTE`; righe sostituite; righe in uso → `RIGHE_IN_USO`; audit con attore `integrazione`; nessun evento outbox.
- [ ] **Step 2: Test** `S22 a balance altered by hand is detected as SALDO_DIVERGENTE`; nessuna anomalia su dati coerenti; storni inclusi nel ricalcolo.
- [ ] **Step 3:** FAIL. **Step 4:** Implementa. **Step 5:** PASS. **Step 6:** Commit `feat(domain): master data upsert and nightly balance reconciliation`.

### Task 7: Server HTTP, autenticazione, API, OpenAPI, CLI dei token

**Files:** Create `apps/server/src/{app.ts,auth.ts,config.ts,cli.ts,routes/read.ts,routes/commands.ts,routes/master-data.ts,routes/openapi.ts}`; Test `apps/server/test/{auth.test.ts,api.test.ts,openapi.test.ts,cli.test.ts}`.

**Interfaces:**
- Produces:
  - `buildApp(deps: { db: Kysely<DB>; config: ServerConfig; onCommitted?: () => void }): FastifyInstance`.
  - `ServerConfig = { host: string; port: number; allowedOrigins: string[]; crm: { webhookUrl?: string; webhookSecret?: string; timeoutMs: number }; reconcileAt: string }`; `loadConfig(path?: string, env = process.env)` — file JSON facoltativo, override da `NBWMS_*` (`NBWMS_CRM_WEBHOOK_SECRET` ecc.); default `host 127.0.0.1`, `port 8420`, `timeoutMs 10000`, `reconcileAt '02:30'`.
  - `createToken(db, { nome, tipo, ambiti, idUtenteTecnico, scadeIl? }): Promise<{ id: number; token: string }>` (token `nbw_` + 32 byte base64url; salvato SHA-256), `revokeToken`, `listTokens` (mai l'hash), `authenticate(db, header): Promise<Actor>`.
  - Rotte: `GET /api/v1/giacenze` (filtri `id_articolo`, `id_sede`, `id_ubicazione`, `stato`), `GET /api/v1/disponibilita`, `GET /api/v1/movimenti` (filtri + `limite` max 500, `dopo_id`), `GET /api/v1/ubicazioni`, `GET /api/v1/riserve`; `POST /api/v1/comandi/{nome-kebab}` con header obbligatorio `Idempotency-Key`; `PUT /api/v1/anagrafiche/{tipo}/{id}` (chiave di idempotenza derivata `crm:{tipo}:{id}:{sha256 corpo}` se l'header manca); `GET /api/v1/openapi.json`.
  - Mappatura errori → HTTP: validazione 400, `NON_AUTENTICATO` 401, `NON_AUTORIZZATO` 403, `NON_TROVATO` 404, `RIFERIMENTO_MANCANTE`/`CHIAVE_IDEMPOTENZA_RIUSATA`/`CONFLITTO_VERSIONE` 409, altri errori di dominio 422, imprevisti 500 senza dettagli interni.
  - CLI `nbwms token crea --nome <n> --ambiti a,b [--scade AAAA-MM-GG]` (crea utente tecnico `integrazione-<nome>` se manca; stampa il token una volta), `token revoca <id>`, `token elenco`, `verifica-saldi`, `serve [--config file]`; variabile `NBWMS_DB` per il percorso del database.

- [ ] **Step 1: Test** `auth.test.ts`: token valido → attore integrazione con ambiti; scaduto, revocato, malformato, assente → 401 `NON_AUTENTICATO`; `Origin` non ammesso → 403; nessuna risposta contiene `hash_token` (Review Focus 3).
- [ ] **Step 2: Test** `api.test.ts` con `app.inject`: giacenze e disponibilità filtrate; comando `move-stock` senza `Idempotency-Key` → 400; ripetuto con la stessa chiave → stessa risposta; token senza `wms:stock` → 403; upsert anagrafica → 200 e poi lettura; errore di dominio → 422 con `{ ok:false, errore:{ codice, messaggio } }`.
- [ ] **Step 3: Test** `openapi.test.ts`: documento OpenAPI 3.1 con tutte le rotte, schemi presenti, `securitySchemes.bearer`.
- [ ] **Step 4: Test** `cli.test.ts`: `token crea` stampa un token che autentica; `token elenco` non mostra il token.
- [ ] **Step 5:** FAIL. **Step 6:** Implementa (aggiungi `fastify`, `zod` alle dipendenze giuste; `bin: { nbwms }` in `apps/server`). **Step 7:** PASS. **Step 8:** Commit `feat(server): REST API, token auth, OpenAPI and CLI`.

### Task 8: Worker outbox, firma degli avvisi, job notturno

**Files:** Create `apps/server/src/{outbox-worker.ts,scheduler.ts}`; Test `apps/server/test/{outbox-worker.test.ts,scheduler.test.ts}`.

**Interfaces:**
- Consumes: `OUTBOX_EVENTO`, `openAnomaly`, `ServerConfig.crm`.
- Produces:
  - `class OutboxWorker { constructor(db, config, clock?, fetchImpl?); wake(): void; drain(): Promise<number>; start(): void; stop(): Promise<void> }` — ordine per `id_evento`; richiesta `POST` JSON `{ id, sequenza, tipo, creato_il, dati }` con header `X-NBWMS-Evento`, `X-NBWMS-Timestamp` (secondi Unix), `X-NBWMS-Firma: sha256=<hex HMAC-SHA256(secret, timestamp + "." + corpo)>`; `redirect: 'manual'` e timeout `crm.timeoutMs` (redirect o timeout = fallimento); 2xx → `inviato`; altrimenti `tentativi+1`, `ultimo_errore`, `prossimo_tentativo` con attese 10 s, 60 s, 300 s, 1.800 s, poi 3.600 s; oltre 24 h dalla creazione → `errore` + anomalia `AVVISO_CRM_NON_CONSEGNATO` (una per evento); senza `webhookUrl` non invia nulla.
  - `signPayload(secret: string, timestamp: number, body: string): string` (esportata, per la guida CRM).
  - `scheduleDaily(at: 'HH:MM', job: () => Promise<void>, clock?)` per `reconcileBalances`.

- [ ] **Step 1: Test** con server HTTP locale finto (`node:http` su porta 0): evento consegnato con firma verificabile; CRM che risponde 500 poi 200 → consegnato al secondo tentativo, una sola consegna riuscita; CRM lento oltre il timeout e CRM con 302 → fallimento e nuovo tentativo programmato (Review Focus 5); dopo 24 h → `errore` + anomalia; ordine di invio per id; `wake()` dopo un comando consegna entro 1 s senza attendere il polling.
- [ ] **Step 2: Test** `scheduler.test.ts` con orologio finto: il job parte all'orario e il giorno dopo.
- [ ] **Step 3:** FAIL. **Step 4:** Implementa e collega in `nbwms serve` (worker avviato, `onCommitted` → `wake`, scheduler della verifica). **Step 5:** PASS. **Step 6:** Commit `feat(server): signed CRM webhooks via outbox and nightly reconciliation`.

### Task 9: Documentazione per il CRM, decisioni, report

**Files:** Create `docs/api/CRM.md`, `docs/report/M1.md`; Modify `docs/DECISIONS.md`, `docs/CHANGELOG.md`, `docs/PIANO.md`, `docs/db/MAPPATURA.md`.

- [ ] **Step 1:** `docs/api/CRM.md` in italiano per chi sviluppa il CRM: creare il token; ordine di invio delle anagrafiche (sedi → fornitori → corrieri → clienti → articoli → ordini); esempi `curl` per ogni `PUT`; lettura giacenze; ricezione avvisi: verifica della firma (esempio Node con `crypto.createHmac`), scarto dei doppioni per `X-NBWMS-Evento`, uso di `sequenza`; risposta 2xx entro 10 s; configurazione `NBWMS_CRM_WEBHOOK_URL` / `NBWMS_CRM_WEBHOOK_SECRET`.
- [ ] **Step 2:** DECISIONS: D-03 chiusa (tranne ordini fornitori del riordino), C-29, ambito `wms:anagrafiche`, dipendenze `fastify` e `zod` (scopo, licenza MIT, dimensione misurata con `du -sh`, alternative). PIANO.md per M1. CHANGELOG.
- [ ] **Step 3:** `npm test -- --coverage` ≥ 80% su `packages/domain`, `packages/shared`, `apps/server`; push; CI verde sui tre sistemi.
- [ ] **Step 4:** `docs/report/M1.md` secondo PROMPT §5. Commit `docs: CRM integration guide, decisions and M1 report`.
