# Registro decisioni · NB WMS

Gli agenti leggono questo file **prima di ogni milestone** e lo aggiornano dopo ogni risposta del committente. Una decisione `APERTA` con il campo "Blocca" compilato impedisce di chiudere quella milestone. Se la decisione non arriva in tempo, si lavora sul valore predefinito, purché sia facilmente modificabile, e lo si scrive qui.

Formato: `ID · Stato · Tema · Domanda / decisione · Predefinito · Blocca`

| ID | Stato | Tema | Domanda o decisione | Predefinito | Blocca |
|---|---|---|---|---|---|
| D-02 | APERTA | Sedi | Il prototipo ha Centrale + 3 sedi; il committente parla di "3 magazzini di cui 1 centrale" e di negozi in altre sedi. Quante sedi con magazzino e quanti negozi senza magazzino? | 3 sedi con magazzino (1 centrale), configurabili | dati demo M7 |
| D-03 | CHIUSA (tranne ordini fornitori del riordino) | Confine con il CRM | Il WMS ha il proprio database SQLite (C-28); il CRM legge le giacenze in tempo reale dall'API REST di lettura e riceve avvisi `stock.cambiato` firmati (HMAC-SHA256) via `OUTBOX_EVENTO` verso un suo webhook; invia le anagrafiche con `PUT /api/v1/anagrafiche/{tipo}/{id}`. Realizzato in M1, guida in `docs/api/CRM.md`. **Resta aperto** dove si scrivono gli ordini ai fornitori generati dal riordino. | API + eventi | M6 (solo ordini fornitori del riordino) |
| D-04 | APERTA | Schema di base | Serve `schema_crm_nb_computers.sql` (54 tabelle) per progettare la migrazione dei dati legacy. Le anagrafiche usano già nomi e colonne della demo CRM (T-04), quindi **non blocca più M1**. | Anagrafiche dalla demo CRM | M8 |
| D-05 | APERTA | Volumi reali | Disponibili dati reali (DDT/giorno, articoli, ordini)? | Ipotesi di CONTEXT §4 | — |
| D-06 | APERTA | Firma del codice | Il committente ha (o acquisterà) un Apple Developer ID e un certificato di firma per Windows? Senza firma il cliente vede blocchi e avvisi all'installazione. | Build non firmate con istruzioni di sblocco (solo test interni) | M7 |
| D-07 | APERTA | Data obiettivo | Entro quando serve la prima versione utilizzabile? L'inventario di fine 2026 è a pochi giorni: realisticamente il modulo inventario sarà pronto per la scadenza infrannuale o per fine 2027. | Milestone in ordine CONTEXT §15 | pianificazione |
| D-08 | APERTA | Arrivo da trasferimento | All'arrivo da un'altra sede, la merce passa da controllo completo come la merce nuova (C-03) o basta la verifica del numero di colli e dei seriali? | Controllo completo (C-03) | M4 |
| D-09 | APERTA | DDT in uscita | Tracciato, serie di numerazione, causali e dicitura: da validare con il consulente fiscale. Serve anche l'XML Peppol o basta il PDF? | PDF + XML facoltativo, serie unica per anno | M4 |
| D-10 | APERTA | Pacchetto preventivi | Contenuto e formato esatto del pacchetto per il commerciale esterno (colonne, prezzi netti o lordi, sconti, IVA, logo). I preventivi da dove arrivano: CRM o import? | xlsx + pdf, colonne come nel prototipo | M3 |
| D-11 | APERTA | Terminali | Marca e modello dei terminali (Zebra, Honeywell, smartphone)? Bastano le modalità tastiera e fotocamera? | HID tastiera + fotocamera | M5 |
| D-12 | APERTA | Stampanti etichette | Marche, modelli, linguaggi (ZPL, TSPL...) e formati delle etichette in uso. | ZPL 203 dpi 100×60 mm + PDF | M5 |
| D-13 | APERTA · REGOLA | Assemblaggio | Ogni modifica che tocca l'assemblaggio va concordata **prima**, con domande (C-09). Nessuna funzione di assemblaggio va implementata senza risposta. | Nessuna funzione di assemblaggio | ogni modifica |
| D-14 | APERTA | Ambiti degli agenti MCP | Quali operazioni possono fare gli agenti senza persona? Proposta: lettura, ricezione, prelievo, inventario (conta), etichette, export; **no** a rilascio merce, approvazione inventari, autorizzazioni; DDT solo con `confirm`. | Proposta in CONTEXT §10 | M6 |
| D-15 | APERTA | Scope CRM nel pacchetto desktop | L'installer per i clienti deve contenere solo il WMS o anche il resto del CRM (preventivi, trattative, centralino)? | Solo WMS + esportazione preventivi | M7 |
| D-16 | APERTA | Valorizzazione | Il cruscotto deve mostrare valori economici della merce (costo medio, ultimo costo) o solo quantità? | Solo quantità; valore se il costo è disponibile dal CRM | M6 |
| D-17 | APERTA | Offline sui terminali in LAN desktop | È accettabile installare un certificato sui terminali per usarli offline con l'edizione desktop? | Sì, con procedura guidata | M5 |

## Decisioni prese

| ID | Data | Decisione | Fonte |
|---|---|---|---|
| C-01…C-26 | 2026-12-09 | Vedi CONTEXT.md §2 | Risposte del committente |
| T-01 | 2026-12-09 | Modello dati v3 sostituisce la v2; stati come VARCHAR+CHECK, niente ENUM | Proposta tecnica |
| T-02 | 2026-12-09 | ~~Database produzione: MySQL 8.4 LTS o MariaDB 10.11/11.4/11.8 LTS~~ **Superata da C-28** | Verifica cicli di vita |
| T-03 | 2026-12-09 | MCP secondo la specifica 2026-07-28 (stateless) con SDK ufficiale | Verifica specifica |
| D-01 | 2026-12-09 | **App desktop con Tauri**: finestra propria con il motore web del sistema (WebKit su macOS, WebView2 su Windows); il server Node (eseguibile SEA, CONTEXT §13.2) gira come processo affiancato (*sidecar*) gestito da Tauri. Nessun Chromium incorporato. Conseguenze per M7: toolchain Rust in CI, due eseguibili da firmare (D-06), test e2e su WebKit e Chromium. Supera la scelta predefinita "browser" di CONTEXT §13.2. | Risposta del committente |
| C-27 | 2026-12-09 | **Codici in maiuscolo**: seriali, barcode interni, EAN/GTIN, SSCC, codici articolo/fornitore/ubicazione, tracking e numeri di documento si normalizzano in maiuscolo (dopo `trim`) all'acquisizione; descrizioni, note e nomi restano testo libero. Il dato grezzo letto resta in `EVENTO_SCANSIONE`. Implementazione: `normalizeCode` in `packages/shared`. | Risposta del committente (opzione C) |
| C-28 | 2026-12-09 | **Solo SQLite**, in tutte le installazioni, anche in produzione; nessun MySQL/MariaDB né migrazioni verso altri database previste. Supera: C-12 (parte database), T-02, CONTEXT §5.1 (colonna Server), §5.2 (dialetto MySQL), §5.4 (concorrenza MySQL), §14.8. | Risposta del committente |
| T-04 | 2026-12-09 | **Modello dati**: lo schema v3 è l'unico modello del magazzino e sostituisce le tabelle di magazzino della demo CRM; le anagrafiche minime prendono nomi e colonne dalla demo CRM (le chiavi coincidono con quelle referenziate dalla v3); esclusi assemblaggio e tabelle solo commerciali. Dettaglio in `docs/db/MAPPATURA.md`. | Delega del committente |
| T-05 | 2026-12-09 | `DECIMAL` della v3 → `REAL` in SQLite. I comandi di dominio (da M1) arrotondano le quantità e scrivono saldi come valori assoluti, mai `quantita = quantita + ?`, per evitare errori di virgola mobile. | Proposta tecnica |
| T-06 | 2026-12-09 | Accesso a SQLite: dialect Kysely proprio su `node:sqlite` (Node 26.15). Transazioni `BEGIN IMMEDIATE`, serializzate dal nostro driver sull'unica connessione (al posto della coda interna di Kysely), che riconosce e blocca con errore l'uso dell'handle esterno dentro una transazione invece di restare fermo per sempre. Migrazioni in un'unica transazione: o tutte o nessuna. Parametri ammessi: null, testo, numeri finiti, bigint nel range sicuro, Uint8Array, booleani (→ 0/1) e Date valide (→ ISO); tutto il resto (undefined, oggetti, array, NaN) è rifiutato con `DB_INVALID_PARAMETER`, perché `node:sqlite` lo scriverebbe come NULL o nelle colonne sbagliate senza errore. | Proposta tecnica, verificata da test |
| C-29 | 2026-12-09 | **Riserva scoperta**: blocco, rettifica in uscita e storno non sono mai rifiutati a causa delle riserve. Se dopo il comando la quantità `disponibile` è inferiore alla `riservata` attiva, nella stessa transazione si apre l'anomalia `RISERVA_SCOPERTA` (articolo, sede, quantità scoperta, ordini coinvolti); la riserva resta e `libera` può essere negativa. La creazione di nuove riserve resta vincolata alla quantità libera (R-22). | Risposta del committente (opzione A) |
| T-07 | 2026-12-09 | Nuovo ambito `wms:anagrafiche`: solo per l'invio delle anagrafiche dal CRM; non è implicato da nessun altro ambito (nemmeno `wms:admin`). Il token del CRM normale ha `wms:read` + `wms:anagrafiche`, più `wms:stock` solo se crea riserve. | Proposta tecnica |
| T-08 | 2026-12-09 | Chiavi di idempotenza dei movimenti: `<chiave del comando>#<n>` per l'n-esimo movimento generato dal comando, così un comando con più movimenti rispetta l'unicità (R-36) e il rinvio è sicuro. Le chiavi sono globali, non per token: due client con la stessa chiave si scontrano (`CHIAVE_IDEMPOTENZA_RIUSATA`). | Proposta tecnica |
| T-09 | 2026-12-09 | Storno: mappatura INBOUND↔OUTBOUND, ADJ_IN↔ADJ_OUT; TRANSFER, BLOCK e RELEASE con la stessa causale e posizioni scambiate; lo storno deve essere l'inverso esatto. Stock in `bloccato` richiede sempre un `motivo_blocco`: obbligatorio in `AdjustAuthorized` e in `ReverseMovement` quando lo storno ricade in `bloccato`. | Proposta tecnica (revisione T4) |
| T-10 | 2026-12-09 | In M1 i movimenti sono solo **dentro la stessa sede**: un TRANSFER tra sedi è rifiutato fino a M4 (transito, R-23). | Proposta tecnica |
| T-11 | 2026-12-09 | `gestione` (seriale/quantità) dell'articolo è derivata da `serializzato` se il CRM non la indica, e non può cambiare finché esistono giacenze o esemplari; incoerenza tra i due campi = errore di validazione. | Proposta tecnica (revisione T6) |
| T-12 | 2026-12-09 | `PUT` delle anagrafiche senza `Idempotency-Key`: chiave casuale nuova a ogni chiamata (il PUT per id è idempotente per natura; una chiave derivata dal corpo perdeva la sequenza A→B→A). Con l'header, la chiave è usata com'è. | Proposta tecnica (revisione T7) |
| T-13 | 2026-12-09 | Partita IVA e codice fiscale delle anagrafiche sono normalizzati come codici (maiuscolo, senza spazi ai bordi; C-27). | Proposta tecnica |
| T-14 | 2026-12-09 | **Scostamento da CONTEXT §5.4, da rivedere in M2**: creazione, revoca e elenco dei token da riga di comando (`nbwms token ...`) scrivono direttamente `TOKEN_ACCESSO` e `UTENTE` (utente tecnico `integrazione-<nome>`) **senza passare dal motore dei comandi, quindi senza riga di audit** e non in un'unica transazione. Accettato per l'amministrazione da CLI in M1; con il login delle persone (M2) il ciclo di vita dei token passerà dai comandi con audit. | Proposta tecnica, scostamento dichiarato |
| T-15 | 2026-12-09 | L'eseguibile `nbwms` è un lanciatore (`apps/server/bin/nbwms.mjs`) che usa lo strip dei tipi di Node 26 per eseguire i sorgenti TypeScript dei pacchetti del monorepo. Il pacchetto di produzione (bundle / eseguibile SEA come sidecar di Tauri, D-01) è deciso in M7. | Proposta tecnica |

## Dipendenze (E-04)

| Pacchetto | Dove | Scopo | Licenza | Dimensione | Alternative scartate |
|---|---|---|---|---|---|
| `kysely` 0.29 | `@nbwms/db` (runtime) | query builder tipizzato e migrazioni (CONTEXT §5.2) | MIT | 3,4 MB installato (tipi inclusi), nessuna dipendenza; nel bundle finale solo la parte usata | SQL a mano (niente tipi), ORM (più pesanti) |
| `fastify` 5.12 | `@nbwms/server` (runtime) | server HTTP dell'API REST, con validazione e registro integrati | MIT | 3,7 MB il pacchetto (`du -sh node_modules/fastify`); le sue dipendenze (pino 1,2 MB, ajv 2,7 MB, fast-json-stringify 0,9 MB, find-my-way, avvio, @fastify/*, ecc.) sono tutte pure JavaScript, nessun addon nativo; nel bundle finale solo la parte usata | Express (meno strumenti integrati, nessun schema), `node:http` a mano (più codice da mantenere e da proteggere) |
| `zod` 4.6 | `@nbwms/shared`, `@nbwms/domain` (runtime) | schemi di validazione degli input, messaggi in italiano, JSON Schema per OpenAPI | MIT | 8,1 MB installato (`du -sh node_modules/zod`, include sorgenti e tipi), nessuna dipendenza | Validazione scritta a mano (errori e OpenAPI da duplicare), `valibot`/`ajv` (meno integrazione con TypeScript e locale italiana) |
| `typescript` 6 | sviluppo | linguaggio | Apache-2.0 | solo sviluppo | — |
| `vitest` 4, `@vitest/coverage-v8` | sviluppo | test e copertura (CONTEXT §5.2) | MIT | solo sviluppo | `node:test` (meno strumenti per la copertura) |
| `@biomejs/biome` 2 | sviluppo | lint e formattazione in un unico binario | MIT/Apache-2.0 | solo sviluppo | ESLint + Prettier (più pacchetti e configurazione) |
| `@types/node` 26 | sviluppo | tipi di Node | MIT | solo sviluppo | — |

Nessun addon nativo. `better-sqlite3` resta solo come fallback documentato, non installato.
