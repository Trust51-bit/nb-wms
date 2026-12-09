# M1 · Registro movimenti, saldi, riserve, ubicazioni, audit e collegamento CRM · Design

Data: 2026-12-09 · Stato: in approvazione

## Intento

Il cuore del magazzino: ogni variazione di giacenza passa da un comando di dominio che, in un'unica transazione, scrive il movimento immutabile, aggiorna il saldo, registra l'audit ed emette l'evento verso il CRM. Il CRM vede le giacenze **in tempo reale** (D-03) e invia al magazzino le proprie anagrafiche con gli stessi identificativi (risposta del committente: opzione A). Ricezione, prelievo e inventari (M2–M4) si costruiranno su questi comandi.

Fonte di verità: `docs/CONTEXT.md` (§5.4, §5.6, §7 R-20…R-23, R-36, R-38) con le decisioni di `docs/DECISIONS.md` (C-27, C-28, T-04…T-06, D-01).

## Decisioni del committente prese per M1

| ID | Decisione |
|---|---|
| D-03 (chiusa) | Il collegamento con il CRM si fa in M1. **Anagrafiche: CRM → WMS** tramite API, stessi identificativi (articoli, sedi, fornitori, clienti, corrieri, ordini clienti e fornitori con le righe). **Giacenze: WMS → CRM** in tempo reale con avvisi (webhook) più API di lettura. Il CRM è su misura e gli aggiornamenti li installa il committente: la parte CRM (chiamate e ricezione degli avvisi) la realizza il committente seguendo la documentazione API che produciamo. |

Resta aperto per D-03: dove si scrivono gli ordini ai fornitori generati dal riordino (M6).

## Obiettivi

1. **Motore dei comandi** (`packages/domain`): ogni comando ha la forma di CONTEXT §5.4 — input Zod, permessi (ruolo o ambiti del token), transazione, idempotenza, regole, movimento + saldo, audit, outbox.
2. **Comandi di M1**:
   - `CreateLocation`, `UpdateLocation`, `GenerateLocations` (generatore zona-corsia-scaffale-livello-posizione, M03), `ImportLocationsCsv`;
   - `MoveStock` (TRANSFER nella stessa sede, stato invariato, R-23 primo punto);
   - `BlockStock` / `ReleaseStock` (STOCK_BLOCK / STOCK_RELEASE con motivo; il motore è quello che useranno i controlli di M2);
   - `AdjustAuthorized` (ADJUSTMENT_IN / ADJUSTMENT_OUT, solo `amministratore`, motivo obbligatorio; in M3 le rettifiche nasceranno dall'approvazione dell'inventario, R-32);
   - `Reserve` / `ReleaseReservation` (R-22);
   - `ReverseMovement` (storno con `id_movimento_stornato`, R-20);
   - `UpsertMasterData` per ciascuna anagrafica (chiamato dall'API del CRM).
3. **Regole con test che citano l'identificativo**: R-20, R-21, R-22, R-23 (solo intra-sede), R-36, R-37 (concorrenza su due operazioni simultanee), R-38, R-19 (la sede del movimento è quella dell'ubicazione).
4. **Verifica notturna dei saldi** (S22): ricalcolo dei saldi dal registro; per ogni differenza un'anomalia `SALDO_DIVERGENTE`; eseguibile anche a mano (`nbwms verifica-saldi`).
5. **Server HTTP** (`apps/server`) con API REST versionata `/api/v1`:
   - lettura: giacenze per articolo/sede/ubicazione/stato, disponibilità (`V_DISPONIBILITA`), movimenti filtrabili, scheda ubicazione, riserve;
   - scrittura: i comandi sopra;
   - anagrafiche dal CRM: `PUT /api/v1/anagrafiche/{tipo}/{id}` (upsert idempotente con lo stesso id del CRM);
   - documentazione **OpenAPI** generata dagli schemi Zod, servita su `/api/v1/openapi.json`, più una guida in italiano per chi sviluppa la parte CRM (`docs/api/CRM.md`).
6. **Avvisi al CRM** (outbox): a ogni movimento, nella stessa transazione, un evento `stock.cambiato` con i valori aggiornati di `V_DISPONIBILITA` per articolo e sede. Un worker nel server lo invia subito dopo il commit; se il CRM non risponde ritenta con attese crescenti, senza perdere né duplicare eventi lato magazzino (consegna "almeno una volta": il CRM scarta i doppioni con l'id evento).
7. **Accesso**:
   - token di integrazione (`TOKEN_ACCESSO`, tipo `integrazione`) salvati come hash, con ambiti e scadenza; creati da riga di comando (`nbwms token crea`), mostrati una sola volta;
   - nuovo ambito **`wms:anagrafiche`** per l'upsert delle anagrafiche (più ristretto di `wms:admin`);
   - avvisi firmati con HMAC-SHA256 (segreto condiviso fuori dal database: variabile d'ambiente o file di configurazione, E-06);
   - validazione dell'header `Origin` se presente (CONTEXT §5.6); le chiamate server-a-server senza `Origin` sono ammesse solo con token.
8. **CLI** (`apps/server`): `nbwms serve`, `nbwms token crea|revoca|elenco`, `nbwms verifica-saldi`.

## Non obiettivi (M1)

- Interfaccia web, login degli utenti umani e gestione utenti (M2 con le prime schermate; i comandi accettano già un attore "utente" e i test lo usano).
- Ricezione, controllo, prelievo, DDT, inventario (M2–M4); trasferimenti tra sedi (R-23 punti 2–3, M4 con M09).
- MCP (M6), anche se i comandi sono già quelli che userà.
- HTTPS e PWA (M5/M8): in M1 il server ascolta in HTTP; l'edizione desktop solo su `127.0.0.1` (§5.6).

## Anti-obiettivi

- Qualunque scrittura su `SALDO_STOCK`, `MOVIMENTO_STOCK`, `RISERVA` fuori dal motore dei comandi (R-20). Un test cerca `insertInto('SALDO_STOCK')`/`updateTable('SALDO_STOCK')` fuori dal motore e fallisce se li trova.
- Un evento al CRM perso o inviato per un movimento annullato (rollback).
- Un saldo aggiornato con `quantita = quantita + ?` (T-05): si legge, si calcola arrotondato, si scrive il valore assoluto.
- Segreti in chiaro nel database o nei log.

## Scelte tecniche (mie, da confermare leggendo)

| Tema | Scelta | Motivo | Alternative scartate |
|---|---|---|---|
| Server HTTP | **Fastify 5** | indicato da CONTEXT §5.2; validazione, hook, test con `inject` senza aprire porte | `node:http` puro: più codice per routing, errori e test |
| Validazione | **Zod 4** con `z.toJSONSchema` per l'OpenAPI | schemi condivisi server/MCP/client (§5.2), JSON Schema nativo senza librerie in più | librerie OpenAPI dedicate (dipendenze in più) |
| Dove stanno i comandi | `packages/domain`: regole pure (calcolo saldi, permessi, transizioni di stato) separate dai comandi, che ricevono la transazione Kysely come parametro | §5.3 vuole il dominio senza I/O diretto: il database arriva dall'esterno | comandi nel server (MCP li duplicherebbe) |
| Schemi Zod e codici d'errore | `packages/shared` | condivisi da server, MCP e interfaccia | — |
| Idempotenza | nuova tabella `COMANDO_ESEGUITO(chiave_idempotenza PK, comando, esito JSON, id_utente, creato_il)`: la stessa chiave restituisce l'esito salvato; la stessa chiave con un comando diverso è un errore | `RISERVA` e le ubicazioni non hanno una chiave propria; vale per tutti i comandi (R-36) | chiavi sparse per tabella |
| Outbox | colonne aggiunte a `OUTBOX_EVENTO`: `destinazione`, `ultimo_errore`, `inviato_il`; attese tra tentativi 10 s, 1 min, 5 min, 30 min, poi ogni ora; dopo 24 h stato `errore` e anomalia | il CRM può restare spento per ore senza perdere eventi | invio diretto dal comando (perso al rollback o a un crash) |
| Firma avvisi | header `X-NBWMS-Evento` (id), `X-NBWMS-Timestamp`, `X-NBWMS-Firma: sha256=<HMAC(timestamp + "." + corpo)>` | schema diffuso, protegge anche dalla ripetizione | nessuna firma (il CRM accetterebbe avvisi falsi) |
| Hash dei token | SHA-256 di un token casuale da 32 byte | il token ha già entropia piena; argon2 serve per le password umane | argon2 (lento per ogni richiesta senza beneficio) |
| Utente di sistema | migrazione `0009` crea l'utente tecnico `sistema` (password non utilizzabile) per job notturno e anomalie automatiche | `ANOMALIA.id_utente` è obbligatorio | id_utente nullable (cambia lo schema v3) |
| Tipo anomalia | `SALDO_DIVERGENTE` (blocca chiusura: no; richiede autorizzazione: sì) e `AVVISO_CRM_NON_CONSEGNATO` aggiunti in `0009` | servono a S22 e all'outbox | — |
| Arrotondamento | quantità a 3 decimali (`Math.round(x*1000)/1000`), confronto saldi con tolleranza 0,0005 | T-05 | — |

## Forma di un comando

```
execute(ctx, command, input) → esito
  ctx = { db, attore: { tipo: 'utente'|'integrazione'|'sistema', id_utente, id_token?, ruolo?, ambiti? }, origine: 'ui'|'api'|'mcp'|'import'|'sistema', chiave_idempotenza }
```

1. valida `input` con lo schema Zod del comando → `ERRORE_VALIDAZIONE` con i campi in italiano;
2. permessi: ruolo (tabella CONTEXT §5.6) o ambito del token → `NON_AUTORIZZATO`;
3. `db.transaction()` (BEGIN IMMEDIATE, T-06);
4. cerca `chiave_idempotenza` in `COMANDO_ESEGUITO`: se c'è, restituisce l'esito salvato senza fare altro;
5. applica le regole, scrive movimenti e saldi tramite un unico modulo `ledger` (l'unico che tocca `SALDO_STOCK`/`MOVIMENTO_STOCK`);
6. scrive `AUDIT_EVENTO` (attore, comando, entità, prima/dopo) e gli eventi outbox;
7. salva l'esito in `COMANDO_ESEGUITO`; commit; sveglia il worker dell'outbox.

Errori di dominio: una classe con codice stabile (es. `SALDO_INSUFFICIENTE`, `RISERVA_OLTRE_DISPONIBILE`, `UBICAZIONE_BLOCCATA`) e messaggio italiano per l'utente; l'API li restituisce in un formato unico `{ ok: false, errore: { codice, messaggio, campi? } }`, le risposte riuscite come `{ ok: true, dati }`.

## Test

- Unità (dominio puro): calcolo saldi, transizioni di stato ammesse per causale (tabella dei commenti della v3 su `MOVIMENTO_STOCK`), permessi per ruolo/ambito.
- Integrazione (SQLite in memoria e su file): ogni comando, con test nominati per regola (`R-20 …`, `R-21 …`, `R-22 …`, `R-36 …`, `R-37 …`, `R-38 …`, `R-19 …`).
- Concorrenza: due riserve simultanee sull'ultima quantità libera → una riesce, l'altra `RISERVA_OLTRE_DISPONIBILE`.
- API: Fastify `inject` per autenticazione, ambiti, formato errori, OpenAPI valido.
- Outbox: un server HTTP finto che risponde 500 e poi 200 → l'evento arriva una volta con firma valida; un rollback non produce eventi.
- S22: un saldo alterato a mano viene rilevato con un'anomalia.

## Precisazioni dopo la revisione (scelte di Claude salvo dove indicato)

1. **Chiavi di idempotenza**: la chiave del comando vive in `COMANDO_ESEGUITO`; ogni movimento scritto da quel comando ha la chiave derivata `<chiave>#<n>` (n = 1, 2, … nell'ordine di scrittura), così l'indice univoco di `MOVIMENTO_STOCK` resta invariato.
2. **Storno (`ReverseMovement`)**: solo `amministratore`; sempre totale; ammesso per tutte le causali tranne uno storno (non si storna uno storno); un movimento si storna una sola volta (controllo su `id_movimento_stornato`); il movimento opposto deve rispettare R-21: se la merce nel frattempo non c'è più, errore `SALDO_INSUFFICIENTE` senza forzature. Motivo obbligatorio.
3. **Articoli serializzati**: inclusi in M1. Per `gestione = 'seriale'` i comandi richiedono l'esemplare (`id_unita_prodotto`), quantità sempre 1; il ledger aggiorna nella stessa transazione ubicazione e stato di `UNITA_PRODOTTO` con blocco ottimistico su `versione` (CONTEXT §5.4). Le riserve possono indicare l'esemplare o solo l'articolo.
4. **Giacenza iniziale**: in M1 si carica con `AdjustAuthorized` (ADJUSTMENT_IN, motivo "giacenza iniziale"); i test usano lo stesso comando. L'import massivo delle giacenze esistenti è in M8 (migrazione dal CRM); la ricezione normale arriva in M2.
5. **Anagrafiche dal CRM**: tipi `sedi`, `articoli` (con l'estensione `ARTICOLO_WMS` nello stesso corpo, facoltativa), `fornitori`, `clienti`, `corrieri`, `ordini-clienti` (con righe), `ordini-fornitori` (con righe). Mai cancellazioni: si disattiva (`attivo = 0` o stato `annullato`). Un riferimento a un'anagrafica non ancora inviata → `409 RIFERIMENTO_MANCANTE` con il nome del campo: il CRM invia prima le anagrafiche base. Le righe di un ordine sono sostituite in blocco, salvo quelle già usate da riserve (errore esplicito). Ogni upsert scrive audit (attore `integrazione`), nessun evento outbox. Tabella tipo → tabella in `docs/db/MAPPATURA.md`.
6. **Ambiti**: lettura → `wms:read`; `MoveStock`, `BlockStock`, `ReleaseStock`, `Reserve`, `ReleaseReservation` → `wms:stock`; `AdjustAuthorized`, `ReverseMovement`, comandi sulle ubicazioni → `wms:admin`; upsert anagrafiche → `wms:anagrafiche`. Il token del CRM si crea di default con `wms:read` + `wms:anagrafiche`; `wms:stock` si aggiunge solo se il CRM deve creare riserve.
7. **Evento `stock.cambiato`**: uno per coppia (articolo, sede) toccata dalla transazione, con i valori finali di `V_DISPONIBILITA` (istantanea assoluta, non differenza) e `sequenza` = id dell'evento (crescente). Il CRM tiene il valore con la sequenza più alta: così ritentativi fuori ordine non fanno danni. Le coppie toccate solo in ubicazioni di transito generano comunque l'evento (con i valori della vista). URL del CRM e segreto nella configurazione del server (`crm.webhook_url`, `crm.webhook_secret` o variabile d'ambiente); senza URL configurato gli eventi restano in coda con stato `da_inviare`.
8a. **Riserva scoperta** (risposta del committente, opzione A, da registrare come C-29): `BlockStock`, `AdjustAuthorized` (OUT) e `ReverseMovement` non sono mai rifiutati per via delle riserve. Se dopo il comando la quantità `disponibile` di (articolo, sede) è inferiore alla `riservata` attiva, nella stessa transazione si apre un'anomalia `RISERVA_SCOPERTA` (non blocca la chiusura dei carichi, non richiede autorizzazione) che indica articolo, sede, quantità scoperta e gli ordini coinvolti; la riserva resta invariata e `libera` può risultare negativa. R-22 resta valida per la **creazione** delle riserve (`Reserve` rifiuta se supera la quantità libera). Il tipo di anomalia si aggiunge in `0009`. Test: `C-29 …`.
8. **`ReleaseReservation`**: solo da `attiva` a `rilasciata`; su una riserva già chiusa → errore `RISERVA_NON_ATTIVA`. Lo stato `consumata` lo userà l'emissione del DDT (M4).
9. **Ubicazioni**: `ImportLocationsCsv` è tutto-o-niente (una riga errata annulla l'import e l'errore indica riga e campo), separatore `;`, intestazione obbligatoria, codici normalizzati con C-27; `GenerateLocations` crea al massimo 2.000 ubicazioni per chiamata.

## Cosa resta a chi costruisce

- Struttura interna dei file e nomi delle funzioni, purché il modulo `ledger` sia l'unico scrittore di saldi e movimenti.
- Formato del file di configurazione del server (YAML o JSON) e nomi delle variabili d'ambiente, documentati in `docs/api/CRM.md`.
- Orario predefinito della verifica notturna (proposta 02:30, configurabile).

## Uscita verificabile

CI verde sui tre sistemi; test delle regole R-19…R-23 (intra-sede), R-36, R-37, R-38 e dello scenario S22; un CRM simulato nei test riceve gli avvisi firmati; `docs/api/CRM.md` e OpenAPI pronti per chi sviluppa la parte CRM; report M1.
