# Registro decisioni · NB WMS

Gli agenti leggono questo file **prima di ogni milestone** e lo aggiornano dopo ogni risposta del committente. Una decisione `APERTA` con il campo "Blocca" compilato impedisce di chiudere quella milestone. Se la decisione non arriva in tempo, si lavora sul valore predefinito, purché sia facilmente modificabile, e lo si scrive qui.

Formato: `ID · Stato · Tema · Domanda / decisione · Predefinito · Blocca`

| ID | Stato | Tema | Domanda o decisione | Predefinito | Blocca |
|---|---|---|---|---|---|
| D-02 | APERTA | Sedi | Il prototipo ha Centrale + 3 sedi; il committente parla di "3 magazzini di cui 1 centrale" e di negozi in altre sedi. Quante sedi con magazzino e quanti negozi senza magazzino? | 3 sedi con magazzino (1 centrale), configurabili | dati demo M7 |
| D-03 | APERTA (residua) | Confine con il CRM | Il meccanismo è deciso (vedi D-03 in "Decisioni prese"). Resta da decidere dove si scrivono gli ordini ai fornitori generati dal riordino: nel CRM o nel WMS. | Proposta in M6 | M6 |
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
| D-03 | 2026-12-09 | **Collegamento con il CRM**: anagrafiche **CRM → WMS** tramite API (`PUT /api/v1/anagrafiche/{tipo}/{id}`), con gli stessi identificativi del CRM; giacenze **WMS → CRM** in tempo reale con avvisi firmati (webhook `stock.cambiato` dall'outbox) più API di lettura. Il CRM non apre il file SQLite. La parte CRM la realizza il committente seguendo `docs/api/CRM.md`. Resta aperto solo il punto sugli ordini ai fornitori del riordino (M6). | Risposta del committente (opzione A) |
| C-29 | 2026-12-09 | **Riserva scoperta**: blocco merce, rettifica in uscita e storno non sono mai rifiutati per via delle riserve. Se dopo il comando la quantità disponibile di un articolo in una sede è inferiore alla riservata, nella stessa transazione si apre un'anomalia `RISERVA_SCOPERTA` con articolo, sede, quantità scoperta e ordini coinvolti; la riserva resta invariata e la quantità libera può risultare negativa. R-22 vale per la **creazione** delle riserve. | Risposta del committente (opzione A) |
| T-07 | 2026-12-09 | **Ambito `wms:anagrafiche`** per l'invio delle anagrafiche dal CRM, più ristretto di `wms:admin`. Ambiti: lettura `wms:read`; giacenze e riserve `wms:stock`; rettifiche, storni e ubicazioni `wms:admin`; anagrafiche `wms:anagrafiche`. Il token del CRM si crea di default con `wms:read` + `wms:anagrafiche`. | Proposta tecnica (design M1) |
| T-08 | 2026-12-09 | **Registro movimenti protetto anche dal database (R-20)**: la migrazione `0010` aggiunge trigger che rifiutano `UPDATE` e `DELETE` su `MOVIMENTO_STOCK` (errore `SQLITE_CONSTRAINT_TRIGGER` con messaggio in italiano), così il registro resta immutabile anche se qualcuno scrive nel file senza passare dall'applicazione. Le correzioni restano movimenti di storno. Aggiunto l'indice `ix_mov_registrato` sulla data, per ricerche ed esportazioni per periodo: in una prova con 2,25 milioni di movimenti (5 anni simulati) la ricerca dei movimenti di un giorno passa da 72 ms a 0,2 ms. Le query per periodo devono usare un intervallo (`registrato_il >= ? AND registrato_il < ?`), non `LIKE`, che non usa l'indice. | Proposta tecnica, verificata da test |
| T-09 | 2026-12-09 | **Lunghezza massima dei codici: 512 caratteri** (`MAX_CODE_LENGTH` in `packages/shared`). Oltre, `normalizeCode` rifiuta subito il codice con un messaggio chiaro, prima di elaborarlo; rifiuta anche valori che non sono testo. Motivo: con codici di 10 milioni di caratteri l'app restava bloccata circa 1,5 s per codice, e verso 50 milioni Node si chiudeva per memoria esaurita. I codici reali (seriali, EAN/GTIN, SSCC, contenuti GS1, tracking) restano molto sotto il limite, che è comunque una costante facile da cambiare. | Proposta tecnica, verificata da test |

## Dipendenze (E-04)

| Pacchetto | Dove | Scopo | Licenza | Dimensione | Alternative scartate |
|---|---|---|---|---|---|
| `kysely` 0.29 | `@nbwms/db` (runtime) | query builder tipizzato e migrazioni (CONTEXT §5.2) | MIT | 3,4 MB installato (tipi inclusi), nessuna dipendenza; nel bundle finale solo la parte usata | SQL a mano (niente tipi), ORM (più pesanti) |
| `typescript` 6 | sviluppo | linguaggio | Apache-2.0 | solo sviluppo | — |
| `vitest` 4, `@vitest/coverage-v8` | sviluppo | test e copertura (CONTEXT §5.2) | MIT | solo sviluppo | `node:test` (meno strumenti per la copertura) |
| `@biomejs/biome` 2 | sviluppo | lint e formattazione in un unico binario | MIT/Apache-2.0 | solo sviluppo | ESLint + Prettier (più pacchetti e configurazione) |
| `@types/node` 26 | sviluppo | tipi di Node | MIT | solo sviluppo | — |
| `fastify` 5.12 | `@nbwms/server` (runtime) | server HTTP dell'API REST: routing, validazione, hook di autenticazione, test con `inject` senza aprire porte (CONTEXT §5.2) | MIT (dipendenze MIT, ISC, BSD-3-Clause) | 3,9 MB il pacchetto; circa 16 MB con le sue 45 dipendenze (misurato con `du`) | `node:http` puro (più codice per routing, errori e test) |
| `zod` 4.6 | `@nbwms/shared`, `@nbwms/domain`, `@nbwms/server` (runtime) | schemi di input dei comandi condivisi tra server, MCP e interfaccia; `z.toJSONSchema` genera l'OpenAPI senza librerie in più | MIT | 8,2 MB installato (tipi e sorgenti inclusi), nessuna dipendenza; nel bundle solo la parte usata | librerie OpenAPI dedicate (dipendenze in più), validazione a mano |

Nessun addon nativo. `better-sqlite3` resta solo come fallback documentato, non installato.
