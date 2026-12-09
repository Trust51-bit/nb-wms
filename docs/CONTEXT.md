# NB WMS · Contesto di progetto per agenti di sviluppo

Versione 1.0 · 9 dicembre 2026 · Committente: NB Computers S.r.l.

Questo documento è la **fonte di verità** per chi sviluppa l'applicazione. Va letto per intero prima di scrivere codice. Se il codice e questo documento non concordano, prevale il documento. Le modifiche al documento si fanno solo dopo una decisione del committente, registrata in `DECISIONS.md`.

Materiali di origine, nella cartella `riferimenti/` se forniti:

- `CRM_WMS_Multi_DDT.pdf`: proposta tecnica Multi-DDT.
- `ricerca_magazzino.odt`: rientro merce e motore universale di ingresso.
- `wms_multiddt_migration_v2.sql`: migrazione v2, **superata dalla v3**.
- `index_NB_Computers_CRM_WMS_MultiDDT_v3.html`: prototipo a file singolo con localStorage. Serve come riferimento per UX e flussi, **non come codice da riusare**.
- `db/schema_wms_unificato_v3.sql`: modello dati di questo progetto.

---

## 1. Cosa si costruisce

**NB WMS** è un'applicazione per gestire i magazzini di NB Computers: ricezione Multi-DDT, controllo, stoccaggio, prelievo, DDT in uscita, trasferimenti tra sedi, inventari, riordino, prenotazione delle baie, etichette e cruscotto. L'applicazione ha queste caratteristiche:

1. È un'**applicazione web** (interfaccia nel browser, installabile come PWA sui terminali).
2. Viene distribuita come **applicazione desktop per macOS e Windows** con un installer per sistema operativo. Così il committente la manda ai clienti, che la provano in autonomia con dati dimostrativi e un tutorial.
3. In produzione la **stessa base di codice** gira sul server di NB Computers, con database MySQL/MariaDB, ed è usata da più postazioni e terminali.
4. Può essere **gestita da agenti AI tramite MCP** (Model Context Protocol), con gli stessi permessi e la stessa tracciabilità di un utente.
5. È **leggera**: poche dipendenze e nessun browser incorporato, salvo decisione diversa (D-01).

Il CRM commerciale (preventivi, trattative, centralino AI) resta fuori dal perimetro, salvo per i punti di contatto elencati al §3.

---

## 2. Decisioni del committente (vincolanti)

| # | Decisione | Effetto sul sistema |
|---|---|---|
| C-01 | Causali di magazzino **solo generiche**: `INBOUND`, `OUTBOUND`, `TRANSFER`, `STOCK_BLOCK`, `STOCK_RELEASE`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`. | Nessuna causale commerciale nel registro movimenti. |
| C-02 | Il **modulo resi è facoltativo** e va attivato solo per i clienti che lo vogliono (`modulo.resi=false` di default). | Quando è attivo aggiunge una schermata e l'etichetta `contesto_operativo`, ma i movimenti restano generici. |
| C-03 | **Tutta** la merce in ingresso passa dal **controllo umano**: nuova, rientrata, trasferita. | Ogni `INBOUND` porta lo stato a `controllo`. Solo `STOCK_RELEASE`, eseguito da un ruolo autorizzato, la rende `disponibile`. |
| C-04 | Con un DDT la merce **entra subito** fisicamente (giacenza fisica +1), ma resta non disponibile fino al controllo. | La ricezione non aspetta il tecnico; la vendibilità sì. |
| C-05 | Serve un **unico modello dati**. | `db/schema_wms_unificato_v3.sql` sostituisce la v2. |
| C-06 | La **proprietà della merce** è un campo **facoltativo**, solo sugli esemplari rientrati che hanno lo stesso barcode di un esemplare venduto. | `UNITA_PRODOTTO.proprieta_rientro`, mostrato solo in quel caso. |
| C-07 | Laboratorio, cancellazione dati, garanzie, RMA verso fornitori, merce di terzi e RAEE sono **gestiti fuori dal CRM**. | Nessun modulo per questi temi. |
| C-08 | Un rientro si registra indicando solo se il prodotto è **funzionante o non funzionante**. | `stato_funzionale`. Un esemplare non funzionante va in `bloccato` con motivo `NON_FUNZIONANTE`. |
| C-09 | **Assemblaggio**: i PC sono assemblati internamente, i kit sono preparati da esterni. **Ogni modifica dell'app che tocca l'assemblaggio va concordata prima, con domande.** | Regola d'ingaggio vincolante (PROMPT.md, regola E-07). |
| C-10 | Rientrano nel perimetro: riordino automatico, app per i terminali con funzionamento offline, stampa etichette, prenotazione delle baie, cruscotto con collegamenti. | Moduli M07, M08, M10, M11, M12. |
| C-11 | Canali online (e-commerce, marketplace): **predisposti ma spenti** di default. | `CONNETTORE.attivo=false`. |
| C-12 | CRM su misura in **Node.js**. Database fornito in MySQL/MariaDB. Gira sul server del committente e va anche distribuito ai clienti con tutte le funzioni. | Due edizioni, un codice (§5.1). |
| C-13 | Organizzazione: **3 magazzini, di cui 1 centrale**, più negozi in altre sedi. Il numero esatto di sedi è da confermare (D-02). | Sedi e ubicazioni configurabili; nessun numero fisso nel codice. |
| C-14 | Operatori di magazzino: **2 tecnici** a tempo pieno, che fanno sia la ricezione sia il controllo. | Code dei task pensate per 2 persone, con priorità. |
| C-15 | Sistema per la sola NB Computers, ma **configurabile**. | Nessun multi-tenant; tutte le regole sono configurabili da Impostazioni. |
| C-16 | Oggi il **prelievo si fa su carta**. | Va introdotto il prelievo guidato da terminale (M05), con stampa della lista come alternativa. |
| C-17 | Nessun contratto API con i corrieri oggi. | Tracking manuale o tramite link; connettori dei corrieri predisposti ma spenti. |
| C-18 | Inventari di **tutti i tipi**: annuale, ciclico, a campione, per ubicazione, per articolo. | M06. |
| C-19 | **Lotti e scadenze non rilevanti**. | Nessuna gestione per lotto; l'AI 10 del GS1 viene letto ma ignorato. |
| C-20 | Documenti dei fornitori: **soprattutto su carta**, ma vanno gestite anche le altre fonti. | Foto/PDF con OCR facoltativo, inserimento manuale assistito, CSV/Excel, ASN/EDI predisposti. |
| C-21 | Il **DDT in uscita lo emette solo il WMS**. Fatturazione elettronica e conservazione sono esterne. | M05 numera ed emette i DDT; nessuna funzione fiscale oltre al DDT. |
| C-22 | Bisogna poter **inviare i preventivi a un commerciale esterno** come pacchetto Excel o in altri formati standard. | M14 Esportazioni: xlsx, csv, json, pdf. |
| C-23 | **Lettori** di codici e **stampanti per etichette** di tipi diversi, **configurabili**. | Profili dei lettori e driver di stampa (§9). |
| C-24 | La copertura Wi-Fi non è nota: la soluzione deve funzionare **sia con rete sia senza**. | Approccio offline-first sui terminali (§5.5). |
| C-25 | Scadenze critiche: **fine anno** e, a volte, a metà anno (inventari). | Il modulo inventario ha priorità alta (§15). |
| C-26 | App desktop **nativa con Node**, per **Mac e Windows**, **leggera**, con **tutorial**, **gestibile via MCP**, con **un solo installer** da mandare al cliente. | §13. In pratica serve un installer per sistema operativo (vedi §13.1). |

---

## 3. Perimetro

**Dentro**

- M01 Ricezione Multi-DDT e rientri.
- M02 Controllo e smistamento.
- M03 Ubicazioni e stoccaggio.
- M04 Giacenze, movimenti e riserve.
- M05 Prelievo, imballo, DDT in uscita e spedizioni.
- M06 Inventari.
- M07 Riordino.
- M08 Prenotazione baie.
- M09 Trasferimenti tra sedi.
- M10 Dispositivi (lettori e terminali).
- M11 Etichette.
- M12 Cruscotto KPI.
- M13 MCP.
- M14 Esportazioni (compreso il pacchetto preventivi).
- M15 Amministrazione (utenti, ruoli, sedi, impostazioni, connettori).
- M16 Tutorial e modalità di prova.

**Punti di contatto con il CRM** (in sola lettura o tramite importazione, salvo D-03):

- anagrafiche articoli, fornitori, clienti, corrieri e sedi;
- ordini clienti (per riserve e prelievo) e ordini fornitori (per la ricezione);
- preventivi (solo per esportarli al commerciale esterno).

**Fuori**: fatturazione, note di credito, rimborsi, laboratorio, cancellazione dati, garanzie, RMA verso fornitori, merce di terzi, RAEE, lotti e scadenze, centralino AI, trattative, RFID (solo predisposto, §9.4).

---

## 4. Volumi di riferimento

Sono **ipotesi di dimensionamento** per un'azienda informatica con un magazzino centrale e due o tre punti di stoccaggio, non statistiche misurate. Servono per i test di carico e per i dati dimostrativi; vanno sostituite con i dati reali quando disponibili (D-05).

| Grandezza | Valore di progetto | Picco (Black Friday, dicembre, inventario) |
|---|---|---|
| Mezzi in arrivo al centrale | 4–8 al giorno | ×2–3 |
| DDT per mezzo | 1–6 (media 3) | fino a 15 (test: 10) |
| DDT in ingresso al giorno | 15–35 | 80 |
| Colli in ingresso al giorno | 60–200 | 500 |
| Ordini clienti evasi al giorno | 20–80 | 200 |
| Trasferimenti tra sedi al giorno | 5–15 | 30 |
| Anagrafiche articolo | 4.000–10.000 (1.500–3.000 attive) | — |
| Quota di articoli serializzati | 30–40% | — |
| Movimenti al mese | ~50.000 | — |
| Storico da conservare | 5 anni (circa 3 milioni di movimenti) | — |
| Utenti contemporanei | 2 tecnici, 2–5 postazioni d'ufficio, 1–3 agenti MCP | — |

Conseguenze di progetto:

- Il **collo di bottiglia è il controllo umano** (due tecnici). La coda dei controlli deve quindi avere priorità: ordini cliente in attesa, poi cross-docking, poi scorta.
- Una scansione deve rispondere in **meno di 300 ms** sulla rete locale.
- Il database di prova SQLite deve reggere il dataset dimostrativo completo, cioè 6 mesi di movimenti.

---

## 5. Architettura

### 5.1 Due edizioni, un solo codice

| | Edizione **Desktop** (prova/demo, piccoli clienti) | Edizione **Server** (produzione NB Computers) |
|---|---|---|
| Avvio | Installer macOS / Windows, doppio clic | Servizio sul server (systemd / servizio Windows / container) |
| Database | SQLite incorporato tramite `node:sqlite` (nessuna dipendenza nativa) | MySQL 8.4 LTS o MariaDB 10.11 / 11.4 LTS |
| Interfaccia | Browser predefinito su `http://127.0.0.1:<porta>` | HTTPS su dominio interno, PWA sui terminali |
| Rete locale | Opzionale (terminali della stessa LAN, §5.5) | Sì |
| Dati | Dimostrativi, ripristinabili da scenario | Reali |
| MCP | stdio (`nbwms mcp`) e HTTP locale | HTTP con token |

Il codice di dominio non sa quale database c'è sotto. Due adattatori implementano la stessa interfaccia e la stessa suite di test gira su entrambi.

### 5.2 Stack

- **Runtime**: Node.js nella versione LTS corrente al momento della build (verificare; oggi la linea 26.x). TypeScript ovunque.
- **Server HTTP**: Fastify, oppure il solo `node:http` se l'agente dimostra che basta. Validazione degli input con Zod, con schemi condivisi tra server, client e MCP.
- **Accesso ai dati**: Kysely, con dialetti MySQL (`mysql2`) e SQLite (adattatore per `node:sqlite`, da scrivere o da scegliere tra quelli esistenti e testare). Migrazioni versionate nel repository, applicate all'avvio. Nota: `node:sqlite` risulta *release candidate* nelle linee 24.15 e 25.7 e *stabile* dalla 27. Va verificato lo stato nella versione scelta e serve un fallback documentato (`better-sqlite3`).
- **Interfaccia web**: React con Vite, PWA (service worker e manifest), IndexedDB per la coda offline. Lingua italiana, testi centralizzati per future traduzioni. Accessibile da tastiera, perché i lettori in modalità HID scrivono come una tastiera.
- **MCP**: SDK ufficiale TypeScript, revisione della specifica **2026-07-28** (stateless, `server/discover`). Va verificata la versione dell'SDK che la supporta.
- **Esportazioni**: libreria xlsx in puro JS (per esempio ExcelJS), CSV e JSON nativi, PDF generato lato server con una libreria in puro JS.
- **Test**: Vitest (unità e dominio), Playwright (end-to-end sugli scenari di collaudo), test di concorrenza sul motore di scansione.
- **Build desktop**: bundle con esbuild, poi eseguibile singolo con Node SEA (§13).

Vincolo di leggerezza: **nessun addon nativo** nell'edizione desktop, salvo decisione registrata. Ogni nuova dipendenza va motivata in `DECISIONS.md`.

### 5.3 Struttura del repository

```
nb-wms/
  apps/
    server/        API REST, MCP, worker (outbox, stampa, riordino, ricalcolo saldi)
    web/           React PWA: postazione, terminale, amministrazione, tutorial
    desktop/       launcher: avvio server, apertura browser, prima configurazione, backup
  packages/
    domain/        regole pure e comandi (nessun I/O): motore di scansione, ledger, stati
    db/            schema Kysely, migrazioni, adattatori sqlite/mysql, seed e scenari
    shared/        schemi Zod, tipi, codici d'errore, permessi
    devices/       parser GS1, profili dei lettori, driver di stampa (ZPL, TSPL, ...)
    mcp/           definizioni dei tool MCP, generate dai comandi di dominio
  installer/       script per Inno Setup (Windows), pkgbuild/dmg (macOS), firma
  docs/            CONTEXT.md, DECISIONS.md, CHANGELOG.md, guida utente
  e2e/             scenari di collaudo Playwright (§16)
```

### 5.4 Un solo motore di comandi

Ogni scrittura passa da un **comando di dominio**, per esempio `ReceiveScan`, `ConfirmControl`, `MoveStock`, `EmitDdt` o `ApproveInventory`. Ogni comando ha questa forma:

- input validato con Zod;
- controllo dei permessi (ruolo o ambito del token);
- transazione;
- controllo della chiave di idempotenza;
- lock sulle righe o unità coinvolte;
- regole;
- scrittura del movimento e aggiornamento dei saldi;
- evento in audit;
- eventuale evento in outbox.

Interfaccia, API REST, MCP, import di file e sincronizzazione offline chiamano **gli stessi comandi**. Non esistono scorciatoie che scrivono direttamente in giacenza. Il prototipo lo fa in più punti: vedi §14.

Concorrenza:

- MySQL: `SELECT ... FOR UPDATE` sulle righe coinvolte, livello di isolamento READ COMMITTED, retry automatico sui deadlock (al massimo 3).
- SQLite: transazioni `BEGIN IMMEDIATE`, un solo processo scrittore e `busy_timeout`.
- Blocco ottimistico su `UNITA_PRODOTTO.versione`.

### 5.5 Offline e rete

Il problema: i terminali potrebbero non avere sempre il Wi-Fi.

- Il terminale (PWA) scarica una **cache di lavoro**: carichi aperti con documenti e righe, liste di prelievo assegnate, sessioni di inventario assegnate e il dizionario dei codici articolo della sede.
- Senza rete le scansioni vanno in una **coda locale** (IndexedDB), ciascuna con un UUID generato sul terminale come `chiave_idempotenza` e con l'ora del dispositivo.
- Al ritorno della rete la coda si sincronizza in ordine. Il server applica gli stessi comandi. Un evento già visto restituisce il risultato precedente. Un conflitto (per esempio un collo ricevuto nel frattempo da un altro operatore) diventa un'anomalia `CONFLITTO_SINCRONIZZAZIONE` e non viene risolto in silenzio.
- Da offline si può **registrare** (ricevere, prelevare, contare), ma non si possono **decidere** né **rendere disponibile** la merce, emettere DDT o approvare inventari: queste azioni richiedono il server.
- L'interfaccia mostra sempre lo stato di rete e il numero di eventi in coda.

**Vincolo tecnico importante**: service worker, installazione PWA e accesso alla fotocamera richiedono un **contesto sicuro**, cioè HTTPS (fa eccezione solo `localhost`). Quindi:

- **Edizione server**: HTTPS con certificato valido (dominio interno con certificato pubblico tramite verifica DNS, oppure CA aziendale distribuita ai dispositivi).
- **Edizione desktop con terminali in LAN**: la prima configurazione genera una CA locale e un certificato per l'IP o il nome del PC, poi mostra un QR per installare la CA sui terminali Android. L'agente deve verificare come i browser Android trattano le CA installate dall'utente e documentare la procedura. Senza questo passaggio i terminali in LAN funzionano solo online e senza fotocamera.
- Sulla postazione desktop stessa (`localhost`) tutto funziona senza certificati.

### 5.6 Sicurezza e ruoli

| Ruolo | Può |
|---|---|
| `amministratore` | Tutto, comprese impostazioni, utenti, token MCP, autorizzazioni e approvazione inventari. |
| `tecnico_magazzino` | Ricevere, controllare, decidere lo stato (`STOCK_RELEASE`/`STOCK_BLOCK`), stoccare, prelevare, contare, stampare, emettere DDT, gestire anomalie non autorizzative. |
| `logistica` | Trasferimenti, riordino, prenotazione baie, DDT, cruscotto; può approvare chiusure con riserva se l'amministratore glielo delega. |
| `consultazione` | Sola lettura (commerciali, amministrazione). |
| `agente_mcp` | Non è un ruolo umano: un token con ambiti espliciti (§10), attribuito a un utente tecnico. |

Regole di sicurezza:

- Password con hash argon2id o scrypt, mai in chiaro.
- Blocco dopo N tentativi e sessione che scade per inattività, entrambi configurabili. Il prototipo usa 4 tentativi e 20 minuti.
- Token API e MCP salvati come hash, con ambiti e scadenza.
- Ogni comando registra `attore_tipo`, utente, token, dispositivo e origine in `AUDIT_EVENTO`.
- Il server HTTP valida l'header `Origin`, come richiesto anche dalla specifica MCP.
- Nell'edizione desktop si ascolta solo su `127.0.0.1`, finché l'utente non attiva esplicitamente "Consenti terminali in rete locale".

---

## 6. Modello dati unificato

Il riferimento completo è `db/schema_wms_unificato_v3.sql`: 44 tabelle nuove e 2 viste. Lo schema è stato verificato a livello strutturale su SQLite: tabelle, chiavi esterne, indici e viste. Va ancora validato su MySQL/MariaDB reali e contro lo schema di base del CRM (D-04).

### 6.1 Perché questo modello

Il modello unisce i tre documenti in cinque idee:

1. **Carico ≠ documento.** `CARICO_INGRESSO` (il mezzo) è collegato a molti `DOCUMENTO_INGRESSO`. `ALLOCAZIONE_CARICO_RIGA` permette di ripartire una riga su più mezzi.
2. **Documento d'ingresso generalizzato.** DDT del fornitore, DDT di trasferimento da un'altra sede, documento del cliente che restituisce merce, preavviso ASN o "senza documento" (ricezione provvisoria) usano la stessa struttura. Il rientro di un cliente segue così lo stesso flusso della merce nuova, come chiede l'ODT, senza un modulo separato.
3. **Registro immutabile e saldi come proiezione.** `MOVIMENTO_STOCK` contiene solo le 7 causali generiche. `SALDO_STOCK` è aggiornato nella stessa transazione e ricalcolato ogni notte per verifica.
4. **Tre informazioni separate**:
   - *giacenza fisica*: somma dei saldi;
   - *stato*: `controllo` / `disponibile` / `bloccato`, con motivo;
   - *impegno*: `RISERVA`.
   La quantità vendibile è `disponibile − riservata` (vista `V_DISPONIBILITA`).
5. **Identità permanente dell'esemplare.** `UNITA_PRODOTTO` conserva barcode interno e seriale per tutto il ciclo di vita. Uscire non cancella niente: cambia `presenza`. Rientrare crea un nuovo `INBOUND` collegato allo storico.

### 6.2 Mappa delle tabelle

- **Configurazione**: `IMPOSTAZIONE`, `MOTIVO_BLOCCO`, `TIPO_ANOMALIA`, `CONNETTORE`.
- **Spazi**: `UBICAZIONE` (con tipo), `BAIA`, `PRENOTAZIONE_BAIA`.
- **Articoli**: `ARTICOLO_WMS` (estensione, `gestione` seriale o quantità), `CODICE_ARTICOLO` (EAN, GTIN, codici del fornitore e altro, univoci per ambito), `UNITA_PRODOTTO`.
- **Ingresso**: `CARICO_INGRESSO`, `DOCUMENTO_INGRESSO`, `RIGA_DOCUMENTO_INGRESSO`, `CARICO_DOCUMENTO`, `ALLOCAZIONE_CARICO_RIGA`, `UNITA_LOGISTICA` (+`_CONTENUTO`), `RICEVIMENTO_RIGA`.
- **Lavoro**: `TASK_WMS` (controllo, smistamento, stoccaggio, prelievo, conta, trasferimento), `ANOMALIA`, `ALLEGATO`, `EVENTO_SCANSIONE`.
- **Stock**: `MOVIMENTO_STOCK`, `SALDO_STOCK`, `RISERVA`, viste `V_DISPONIBILITA` e `V_AVANZAMENTO_CARICO`.
- **Uscita**: `LISTA_PRELIEVO`, `RIGA_PRELIEVO`, `NUMERATORE`, `DDT_USCITA`, `RIGA_DDT_USCITA`, `SPEDIZIONE_USCITA`, `TRASFERIMENTO`.
- **Inventario**: `SESSIONE_INVENTARIO`, `RIGA_INVENTARIO`.
- **Riordino**: `PARAMETRO_RIORDINO`, `PROPOSTA_RIORDINO`.
- **Etichette**: `STAMPANTE_ETICHETTE`, `MODELLO_ETICHETTA`, `LAVORO_STAMPA`.
- **Dispositivi e accessi**: `DISPOSITIVO`, `TOKEN_ACCESSO`, `AUDIT_EVENTO`.
- **Integrazione**: `OUTBOX_EVENTO`, `ESPORTAZIONE`.
- **Assemblaggio**: blocco **commentato di proposito** (C-09).

### 6.3 Rapporto con lo schema CRM esistente (54 tabelle)

Lo schema di base `schema_crm_nb_computers.sql` **non è stato fornito**. Prima di scrivere migrazioni l'agente database deve fare tre cose:

1. Ottenere il file (D-04) e verificare nomi e tipi di `SEDE`, `UTENTE`, `ARTICOLO`, `FORNITORE`, `CLIENTE`, `CORRIERE`, `ORDINE_FORNITORE`, `RIGA_ORDINE_FORNITORE`, `ORDINE_CLIENTE`, `SERIALE`, `GIACENZA`, `MOVIMENTO`, `RICEZIONE`, `SMISTAMENTO`, `DDT` e `REGISTRO_MODIFICHE`.
2. Proporre la mappatura delle tabelle legacy:
   - `SERIALE` → `UNITA_PRODOTTO` (con `id_seriale_legacy`);
   - `GIACENZA` → vista di compatibilità su `SALDO_STOCK`;
   - `MOVIMENTO` → migrazione storica in `MOVIMENTO_STOCK` con `origine='import'`;
   - `RICEZIONE` e `SMISTAMENTO` → sola lettura;
   - `DDT` → `DDT_USCITA`;
   - `REGISTRO_MODIFICHE` → fusione con `AUDIT_EVENTO`, se compatibile.
3. Sottoporre la mappatura al committente **prima** di eseguirla.

Nell'edizione desktop le tabelle di anagrafica minime (sedi, utenti, articoli, fornitori, clienti, corrieri, ordini) sono create dalle migrazioni del progetto stesso, con gli stessi nomi e tipi, così che il dominio sia identico.

---

## 7. Regole di dominio

Ogni regola ha un identificativo. I test lo citano (`it('R-12 ...')`).

### Ricezione

- **R-01** Un carico si apre per mezzo e sede. Gli si associano zero o più documenti; si possono aggiungere documenti anche dopo l'inizio delle scansioni (DDT tardivo).
- **R-02** Un documento è univoco per `tipo + emittente + numero + serie + data`. Un duplicato viene bloccato e genera l'anomalia `DDT_DUPLICATO`.
- **R-03** La somma delle allocazioni di una riga sui carichi non supera la quantità del documento.
- **R-04** Nel carico aperto la scansione cerca in **tutti** i documenti, in quest'ordine di priorità:
  1. SSCC;
  2. codice interno del collo;
  3. tracking;
  4. riferimento documento + emittente + riga;
  5. seriale (`UNITA_PRODOTTO` o seriali del documento);
  6. SKU / EAN / GTIN / codice fornitore;
  7. ricerca manuale.
  Il risultato è uno di questi:
  - **una** corrispondenza: ricezione automatica;
  - **più** corrispondenze: scelta assistita, senza mai assegnare in modo arbitrario;
  - **nessuna**: anomalia `CODICE_NON_IDENTIFICATO` e area di identificazione.
  L'AI può suggerire, mai decidere.
- **R-05** Un EAN/GTIN identifica il **tipo** di prodotto, non l'esemplare né il documento.
  - Articolo **serializzato**: dopo l'EAN serve il seriale.
  - Articolo **a quantità**: l'operatore conferma la quantità (preimpostata a 1 o a `quantita_per_codice`).
- **R-06** Collo o pallet già ricevuto: nessun incremento, esito `duplicato`, anomalia `SCANSIONE_DUPLICATA` (non bloccante).
- **R-07** Una quantità oltre il residuo della riga viene **bloccata** e genera l'anomalia `ECCEDENZA`, che richiede autorizzazione.
- **R-08** Pallet misto: la scansione dell'unità registra ogni contenuto sulla propria riga. Se una sola riga non ha residuo sufficiente, l'intero pallet viene bloccato e nessun contenuto è registrato.
- **R-09** Ogni ricezione valida produce, in una sola transazione:
  - `RICEVIMENTO_RIGA`;
  - `INBOUND` verso l'ubicazione di ricevimento o di controllo, stato `controllo` (C-03, C-04);
  - un `TASK_WMS` di tipo `controllo`;
  - l'aggiornamento della cache `quantita_ricevuta`;
  - l'evento di audit.
- **R-10** Merce senza documento: si apre un documento `senza_documento` (ricezione provvisoria, **non fiscalmente valida**). Si registra l'INBOUND in `controllo` con anomalia `MERCE_SENZA_DDT`. La merce non diventa disponibile finché l'anomalia è aperta.
- **R-11** Chiusura del carico:
  - con anomalie bloccanti o task di controllo aperti, è vietata;
  - con quantità mancanti, è possibile solo come `chiuso_con_riserva`, con motivo e autorizzazione (amministratore o delegato), e genera l'anomalia `MANCANZA`.

### Rientri e identità

- **R-12** Si scansiona un barcode interno o un seriale di un esemplare con `presenza='uscito'`. Il sistema riconosce l'esemplare, **non** crea un nuovo prodotto e registra un INBOUND collegato all'esemplare. Il documento è `documento_cliente` oppure `senza_documento`.
- **R-13** Esemplare con `presenza='presente'`: si blocca il doppio carico (anomalia `UNITA_GIA_PRESENTE`) e si mostra dove risulta.
- **R-14** Seriale letto diverso da quello atteso (per esempio quello venduto): anomalia `SERIALE_DIVERSO`.
- **R-15** Al rientro l'operatore indica `funzionante` / `non_funzionante` / `da_verificare`.
  - Non funzionante: `STOCK_BLOCK` con motivo `NON_FUNZIONANTE`.
  - Il campo `proprieta_rientro` (azienda / cliente / da verificare) compare **solo** se l'esemplare risulta uscito per vendita, e non è obbligatorio (C-06).
- **R-16** Con `modulo.resi=true` compaiono la schermata "Rientro merce cliente" e l'etichetta `contesto_operativo='RESO_CLIENTE'`. Il tipo di movimento resta `INBOUND` (C-01, C-02).

### Controllo e stato

- **R-17** Solo `tecnico_magazzino` o `amministratore` chiudono un task di controllo. Gli esiti possibili sono:
  - conforme: `STOCK_RELEASE` → `disponibile`;
  - non conforme: `STOCK_BLOCK` con motivo, e trasferimento in quarantena se configurato.
  Una nota è obbligatoria per il blocco.
- **R-18** Destinazioni dopo il controllo:
  - riserva per un ordine cliente (crea `RISERVA`);
  - scorta (task di stoccaggio);
  - trasferimento ad altra sede (M09);
  - cross-docking (task verso la baia di uscita);
  - blocco.
  La destinazione suggerita privilegia gli ordini in attesa.
- **R-19** La sede della giacenza è **sempre quella del carico**. Il prototipo accredita sempre "Centrale": è un bug da non replicare.

### Stock

- **R-20** Nessuno scrive in `SALDO_STOCK` se non il motore dei movimenti. I movimenti non si modificano né si cancellano; si correggono con un movimento di storno (`id_movimento_stornato`).
- **R-21** Un saldo non può diventare negativo: il comando fallisce con un errore esplicito.
- **R-22** Una riserva può consumare solo quantità `disponibile` della stessa sede. La quantità libera non scende mai sotto zero.
- **R-23** Trasferimenti:
  - dentro una sede: `TRANSFER` tra ubicazioni, con stato invariato;
  - tra sedi, alla partenza: `TRANSFER` verso l'ubicazione `TRANSITO` della sede di destinazione, con stato invariato;
  - tra sedi, all'arrivo: `TRANSFER` da `TRANSITO` a ricevimento, seguito da `STOCK_BLOCK` con motivo `IN_VERIFICA`. Il tecnico poi rilascia con `STOCK_RELEASE` (C-03).
  Così restano solo le causali generiche e nessun `TRANSFER` cambia stato. Se il committente decide che all'arrivo basta verificare colli e seriali (D-08), il blocco si salta.

### Uscita

- **R-24** Una lista di prelievo nasce da ordini o trasferimenti. Si preleva **solo** da quantità libera. Il percorso è ordinato per zona, corsia, scaffale, livello e posizione.
- **R-25** Il prelievo si conferma scansionando ubicazione e articolo o esemplare. Per i serializzati il seriale è obbligatorio. In caso di mancanza la riga è `mancante` e genera un'anomalia; c'è una proposta di ubicazione alternativa.
- **R-26** All'imballo si creano le unità logistiche in uscita e le relative etichette.
- **R-27** Il DDT in uscita si emette **solo** dal WMS (C-21):
  - numero progressivo per serie e anno, assegnato in transazione da `NUMERATORE`, senza buchi né duplicati;
  - una volta emesso non si modifica: si annulla con motivo e se ne emette uno nuovo;
  - all'emissione: `OUTBOUND` (o `TRANSFER` verso `TRANSITO` per i trasferimenti), consumo delle riserve, `presenza='uscito'` per gli esemplari.
- **R-28** Contenuti del DDT:
  - minimi del D.P.R. 472/1996: numero progressivo, data, generalità di cedente e cessionario, eventuale incaricato del trasporto, natura, qualità e quantità dei beni;
  - d'uso comune: causale, luogo di destinazione, ora di inizio trasporto, aspetto dei beni, colli, peso, seriali;
  - export PDF e XML secondo la struttura Peppol Despatch Advice del profilo italiano.
  **Il tracciato va validato dal consulente fiscale del committente prima della produzione** (D-09).

### Inventario

- **R-29** Tipi di sessione: annuale, ciclico, a campione, per ubicazione, per articolo. All'avvio si fotografa la quantità teorica (`data_riferimento`). Con conta cieca la quantità teorica non è mai mostrata a chi conta.
- **R-30** I movimenti che avvengono durante la conta, nelle ubicazioni in conta, sono bloccati oppure registrati e riconciliati, secondo `blocca_ubicazioni`.
- **R-31** Con doppia conta, una differenza oltre soglia porta la riga in `da_ricontare`, assegnata a un'altra persona.
- **R-32** Le rettifiche (`ADJUSTMENT_IN`/`ADJUSTMENT_OUT`) nascono **solo** dall'approvazione della sessione da parte di un amministratore. Il report delle differenze (quantità) è esportabile in xlsx e pdf.

### Riordino, baie, anomalie

- **R-33** Il riordino calcola la quantità proiettata:
  `proiettato = libero + in controllo + in arrivo (ordini fornitore aperti) + in transito − riservato`.
  Se `proiettato ≤ punto_riordino`, propone l'acquisto, oppure un trasferimento dalla sede di rifornimento se questa ha quantità libera. Le proposte non diventano **mai** ordini senza approvazione umana.
- **R-34** Le prenotazioni di una baia non si sovrappongono. L'arrivo del mezzo collega la prenotazione al carico. Un mezzo non arrivato oltre la tolleranza diventa `no_show`.
- **R-35** Ogni anomalia ha tipo, contesto, autore e stato. Quelle con `richiede_autorizzazione` si chiudono solo con l'autorizzazione di un amministratore o delegato. Merce danneggiata, non identificata o senza documento non diventa mai disponibile in automatico.

### Trasversali

- **R-36** Idempotenza: lo stesso `chiave_idempotenza` restituisce lo stesso risultato, senza effetti doppi. Vale per UI, API, MCP e sincronizzazione.
- **R-37** Due operatori sulla stessa unità: vince il primo commit; il secondo riceve "già ricevuto" con il nome di chi l'ha ricevuto.
- **R-38** Ogni comando produce un `AUDIT_EVENTO`. Il registro non si cancella dall'interfaccia.

---

## 8. Moduli funzionali

Per ciascun modulo: schermate, comandi principali, criteri di accettazione. Le schermate da terminale sono pensate per una mano sola: campo di scansione sempre a fuoco, pulsanti grandi, conferme sonore o con vibrazione.

**M01 Ricezione Multi-DDT e rientri**

- *Schermate*: elenco carichi; dettaglio del carico con documenti e avanzamento per riga; postazione di scansione; acquisizione del documento (foto/PDF, OCR facoltativo, inserimento manuale assistito, import CSV/Excel); ripartizione di una riga su un altro mezzo; pallet misto; area di identificazione; rientro singolo al banco.
- *Comandi*: `OpenLoad`, `AttachDocument`, `ImportDocument`, `AllocateLine`, `ReceiveScan`, `ReceiveManual`, `ResolveAssisted`, `CreateHandlingUnit`, `CloseLoad`, `CloseLoadWithReserve`.
- *Accettazione*: scenari S01–S10 (§16).

**M02 Controllo e smistamento**

- *Schermate*: coda dei controlli per priorità; scheda del controllo con esito, destinazione e nota; scelta dell'ubicazione.
- *Comandi*: `ConfirmControl`, `BlockStock`, `ReleaseStock`, `AssignDestination`.

**M03 Ubicazioni e stoccaggio**

- *Schermate*: anagrafica ubicazioni (importabile da CSV); generatore di codici (zona-corsia-scaffale-livello-posizione); stampa delle etichette di ubicazione; task di stoccaggio con ubicazione suggerita (quella preferita dell'articolo, altrimenti una dove l'articolo è già presente, altrimenti una vuota della zona).
- *Comandi*: `PutAway`, `MoveStock`.

**M04 Giacenze, movimenti e riserve**

- *Schermate*: giacenze per articolo, sede, ubicazione e stato; scheda dell'esemplare con storico completo; registro dei movimenti filtrabile; riserve.
- *Comandi*: `Reserve`, `ReleaseReservation`, `AdjustAuthorized`.

**M05 Prelievo, imballo, DDT, spedizioni**

- *Schermate*: generazione delle liste (per ordine o a ondata); prelievo guidato; stampa della lista come alternativa alla carta di oggi; imballo; emissione del DDT con anteprima; registrazione della spedizione con tracking manuale o link.
- *Comandi*: `CreatePickList`, `ConfirmPick`, `Pack`, `EmitDdt`, `CancelDdt`, `RegisterShipment`.

**M06 Inventari**

- *Schermate*: creazione della sessione per tipo; assegnazione delle conte; conta da terminale (cieca); riconteggi; differenze; approvazione; report.
- *Comandi*: `StartInventory`, `Count`, `Recount`, `SubmitInventory`, `ApproveInventory`.

**M07 Riordino**

- *Schermate*: parametri per articolo e sede (anche importati da CSV); proposte del giorno; approvazione che genera un ordine al fornitore o un trasferimento. Se gli ordini fornitore stanno nel CRM, l'agente chiede come scriverli: vedi D-03.

**M08 Prenotazione baie**

- *Schermate*: calendario per sede e baia; prenotazione con fornitore o corriere e colli previsti; arrivo che collega la prenotazione al carico.
- *Note*: un link pubblico di prenotazione per i fornitori è fuori perimetro v1.

**M09 Trasferimenti tra sedi**

- Creazione, prelievo, DDT di trasferimento ("Trasferimento tra sedi", non traslativo), transito, ricezione con controllo nella sede di arrivo.

**M10 Dispositivi**

- Registrazione delle postazioni e dei terminali, profili dei lettori, pagina "Prova lettore" (§9.1).

**M11 Etichette**

- Stampanti, modelli, anteprima, stampa di prova, coda con nuovi tentativi (§9.3).

**M12 Cruscotto KPI con collegamenti**

- Ogni numero è **cliccabile** e apre l'elenco filtrato che lo produce: drill-down (§11).

**M13 MCP**

- §10.

**M14 Esportazioni**

- Pacchetto preventivo per il commerciale esterno, in xlsx, csv, json e pdf. Il contenuto (testata, righe, prezzi, sconti, IVA, note, validità) è da confermare (D-10).
- Esportazione di giacenze, movimenti, inventari, anomalie e KPI.
- Lo storico delle esportazioni va in `ESPORTAZIONE`.
- L'invio avviene come download o tramite cartella condivisa. L'invio email è predisposto ma spento.

**M15 Amministrazione**

- Sedi, ubicazioni, baie, utenti e ruoli, token MCP, impostazioni e moduli attivabili, connettori, backup e ripristino (desktop), registro di audit.

**M16 Tutorial e modalità di prova**

- §12.

---

## 9. Dispositivi

### 9.1 Lettori di codici (configurabili)

Il profilo del lettore (`DISPOSITIVO.profilo_scanner`) prevede:

- **Modalità**:
  - `hid_tastiera`: è la più comune; i terminali Zebra e Honeywell la emulano con i propri profili di acquisizione;
  - `intent_android`: per i terminali che inviano i dati tramite intent, gestiti da un piccolo componente; va valutato se serve (D-11);
  - `fotocamera`: smartphone o tablet, tramite BarcodeDetector dove disponibile, altrimenti una libreria JS; richiede HTTPS;
  - `seriale_com`: tramite un bridge separato, fuori dalla v1 salvo richiesta.
- **Prefisso / suffisso**: per esempio Invio o Tab. **Layout tastiera**: un lettore configurato con layout USA su un PC italiano produce caratteri sbagliati, quindi la pagina di prova lo rileva e lo segnala. **Separatore GS** (ASCII 29) per GS1-128 / DataMatrix, con un carattere sostitutivo configurabile se il lettore non lo trasmette. **Tempo massimo tra caratteri**, per distinguere il lettore dalla digitazione umana.
- **Parser GS1** (in `packages/devices`): riconosce gli AI `00` (SSCC, con verifica della cifra di controllo modulo 10), `01`/`02` (GTIN), `21` (seriale), `10` (lotto, ignorato per C-19), `37` (quantità) e `400`/`401` (riferimenti). Il resto viene registrato in `dati_gs1`.
- **Pagina "Prova lettore"**: si scansionano codici campione (EAN-13, Code128, GS1-128 con SSCC, QR, DataMatrix). La pagina mostra ciò che arriva carattere per carattere e propone le correzioni del profilo.

### 9.2 Terminali

Terminali Android aziendali (Zebra, Honeywell e simili), smartphone o tablet con il browser Chrome, con la PWA installata. Vale il vincolo HTTPS del §5.5.

### 9.3 Stampanti per etichette (configurabili)

- **Linguaggi**: ZPL (Zebra), EPL, TSPL (TSC e altre), DPL (Datamax/Honeywell), IPL (Intermec/Honeywell), SBPL (SATO), più **PDF** come uscita universale verso una qualunque stampante di sistema.
- **Connessione**:
  - `tcp_raw`: porta 9100, il modo più semplice e affidabile per le stampanti di rete;
  - `spooler_os`: stampante USB installata nel sistema; invio RAW tramite il sistema operativo (`lp -o raw` su macOS, spooler di Windows);
  - `bridge`: Bluetooth o altro, fuori dalla v1.
- **Modelli** (`MODELLO_ETICHETTA`): template con segnaposto, uno per linguaggio, con anteprima. Il renderer ZPL è il primo. Per gli altri linguaggi l'agente implementa i modelli dei formati presenti presso il committente (D-12) e il fallback PDF.
- **Etichette standard**: prodotto (barcode interno + seriale), collo interno, pallet con SSCC (layout ispirato alla GS1 Logistic Label), ubicazione, spedizione.
- Stampa con **coda** (`LAVORO_STAMPA`), nuovi tentativi, ristampa tracciata. La ristampa non modifica le quantità.

### 9.4 RFID: cos'è e cosa si fa

L'RFID identifica gli oggetti tramite **etichette radio** (tag) lette da un'antenna, senza bisogno di vederle. In un magazzino si usano soprattutto i tag passivi UHF, che non hanno batteria e si leggono a qualche metro. Un lettore ne legge molti in pochi secondi, per esempio un pallet intero o uno scaffale durante l'inventario.

Ha però costi e limiti:

- servono tag su ogni oggetto e lettori fissi o portatili;
- metallo e liquidi disturbano la lettura, e notebook e componenti sono pieni di metallo;
- richiede una taratura sul posto;
- conviene soprattutto con volumi alti o con merce senza codici affidabili.

**Per NB Computers (2 operatori, merce già dotata di barcode e seriali) non è consigliato ora.** Nel sistema resta solo predisposto: `tipo_scansione` / `simbologia` accettano RFID e un bridge esterno può inviare letture tramite l'API come un qualsiasi lettore.

---

## 10. MCP: gestione da parte di agenti

- **Trasporti**:
  - `stdio`: comando `nbwms mcp`, per agenti sulla stessa macchina;
  - Streamable HTTP su `/mcp`: edizione server e desktop con LAN attiva.
  Specifica **2026-07-28**: protocollo stateless, `server/discover`, header `MCP-Protocol-Version`, `Mcp-Method` e `Mcp-Name`, validazione di `Origin`. Va usato l'SDK ufficiale nella versione che supporta questa revisione.
- **Autenticazione**: token `agente_mcp` (Bearer) con ambiti. In stdio il token si passa tramite variabile d'ambiente. Ogni azione è attribuita all'utente tecnico del token e registrata con `attore_tipo='agente_mcp'`.
- **Ambiti**: `wms:read`, `wms:receive`, `wms:control`, `wms:stock`, `wms:pick`, `wms:ddt`, `wms:inventory`, `wms:reorder`, `wms:dock`, `wms:labels`, `wms:export`, `wms:admin`.
- **Tool**: sono generati dagli stessi comandi di dominio, quindi non c'è logica duplicata. Nomi in snake_case con prefisso `wms_`. Elenco minimo:

| Tool | Ambito | Note |
|---|---|---|
| `wms_query_stock` | read | per articolo, sede, ubicazione, stato |
| `wms_get_unit_history` | read | storico di un esemplare da barcode o seriale |
| `wms_list_loads` / `wms_get_load` | read | con avanzamento |
| `wms_open_load` / `wms_attach_document` / `wms_import_document` | receive | |
| `wms_receive_scan` | receive | richiede `idempotency_key` |
| `wms_resolve_assisted` | receive | |
| `wms_list_tasks` / `wms_confirm_control` | control | `confirm_control` richiede l'ambito `control`, che **non** viene dato di default agli agenti |
| `wms_move_stock` / `wms_reserve` | stock | |
| `wms_create_pick_list` / `wms_confirm_pick` | pick | |
| `wms_emit_ddt` | ddt | **irreversibile**: richiede `confirm: true` e permette `dry_run: true` per l'anteprima |
| `wms_close_load` | receive | la chiusura con riserva richiede `confirm: true` e l'ambito `admin` |
| `wms_start_inventory` / `wms_count` / `wms_inventory_differences` | inventory | l'approvazione **non** è esposta all'MCP in v1 |
| `wms_reorder_proposals` / `wms_decide_proposal` | reorder | |
| `wms_book_dock` | dock | |
| `wms_print_label` | labels | |
| `wms_export` | export | |
| `wms_list_anomalies` / `wms_resolve_anomaly` | receive | le autorizzazioni restano agli umani |
| `wms_get_kpi` | read | |

- **Resources**: `wms://docs/context` (questo documento, in forma ridotta), `wms://docs/rules`, `wms://schema`, `wms://loads/{id}`, `wms://units/{barcode}`.
- **Prompts**: `ricevi_carico`, `prepara_inventario`, `analizza_anomalie_giornata`.
- **Sicurezza**:
  - limite di frequenza per token;
  - ogni tool che scrive accetta `dry_run`;
  - il testo che arriva da documenti o OCR è trattato come dato, mai come istruzione;
  - nessun tool restituisce segreti o hash.
- Un **agente di test** e2e usa l'MCP per eseguire gli scenari di collaudo (§16): è anche la prova che l'MCP funziona.

---

## 11. Cruscotto KPI (con collegamenti)

Ogni indicatore ha una definizione, la fonte (vista o query) e un **link** all'elenco filtrato.

| KPI | Definizione | Clic su |
|---|---|---|
| Carichi aperti | carichi non chiusi | elenco carichi |
| Avanzamento di oggi | ricevuti / previsti sui carichi del giorno | carichi del giorno |
| Coda controlli | task `controllo` aperti, per priorità e anzianità | coda controlli |
| Tempo medio in controllo | da INBOUND a STOCK_RELEASE/BLOCK | esemplari più lenti |
| Anomalie aperte | per tipo | elenco anomalie |
| Merce bloccata | quantità e valore per motivo | giacenze bloccate |
| Ordini pronti da prelevare | ordini con riserve complete | liste di prelievo |
| Evasione puntuale | ordini spediti entro la data promessa / totale | ordini in ritardo |
| Accuratezza inventario | righe senza differenza / righe contate | differenze |
| Sotto scorta | articoli con proiettato ≤ punto di riordino | proposte di riordino |
| Baie di oggi | prenotazioni, arrivi, no-show | calendario |
| Produttività | scansioni e controlli per operatore e ora | registro scansioni |
| Rientri (solo con modulo resi) | rientri per esito funzionale | elenco rientri |

Filtri globali: sede, periodo, operatore. Esportazione in xlsx/pdf (M14).

---

## 12. Tutorial e modalità di prova

- **Prima configurazione** (desktop):
  1. lingua e nome dell'azienda;
  2. scelta tra *"Prova con dati dimostrativi"* e *"Inizia vuoto"*;
  3. utente amministratore;
  4. eventuale apertura alla rete locale e certificato per i terminali (§5.5);
  5. creazione facoltativa di un token MCP con le istruzioni per collegare un agente.
- **Dati dimostrativi**:
  - 3 sedi, di cui 1 centrale (configurabili, D-02);
  - 2 tecnici, 1 logistica, 1 amministratore;
  - circa 300 articoli di vari marchi, più componibili a marchio interno, 35% serializzati;
  - 6 fornitori, 4 corrieri;
  - circa 6 mesi di movimenti generati in modo coerente (i saldi tornano dal registro);
  - carichi aperti con 10 DDT, pallet misti, rientri, una sessione di inventario in corso, proposte di riordino.
- **Visita guidata** per ruolo (tecnico, logistica, amministratore), sul modello del prototipo, che è già efficace: passi numerati, ciascuno esegue un'azione reale sui dati dimostrativi e spiega che cosa è successo e perché.
- **Scenari di prova**: un pannello elenca S01–S20 (§16). Per ogni scenario c'è un pulsante *"Prepara"*, che ripristina i dati dello scenario. L'utente esegue i passi. *"Verifica"* controlla automaticamente l'esito e mostra ✓ o ✗ con spiegazione. È lo strumento con cui il cliente prova **tutte le funzioni** in autonomia.
- **Guida in linea** offline (`/aiuto`): una pagina per modulo, glossario e risoluzione dei problemi dei lettori e delle stampanti. La stessa guida è esportabile in PDF.
- **"Ripristina dati dimostrativi"** sempre disponibile in modalità prova, con conferma.

---

## 13. Distribuzione desktop

### 13.1 Un installer per sistema operativo

Un singolo file che si installi sia su macOS sia su Windows **non esiste**: i formati eseguibili sono diversi. Si consegnano quindi **un installer per Windows e uno per macOS**, eventualmente in un'unica cartella o pagina di download. Ciascuno è autonomo: niente Node.js da installare, niente database da configurare.

### 13.2 Scelta tecnica (decisione predefinita, D-01)

- **Node SEA (Single Executable Application)**: il server, il bundle JS e gli asset web diventano un unico eseguibile per piattaforma. Gli asset si incorporano tramite l'API `sea.getAsset` o la VFS, se disponibile nella versione scelta.
- **Interfaccia nel browser predefinito**: è la soluzione più leggera, perché non include Chromium. Il launcher:
  - mostra un'icona nella barra di sistema, se realizzabile senza addon nativi; altrimenti una piccola finestra del terminale nascosta o minimizzata, da valutare;
  - apre automaticamente il browser;
  - gestisce avvio, arresto, porta occupata e istanza già aperta.
- Database `node:sqlite`, quindi nessun addon nativo.
- **Alternativa**, se il committente vuole una finestra propria dell'app: Electron, più pesante ma con finestra dedicata, stampa e porte seriali più semplici. Va decisa prima della milestone M7 (D-01).
- **Dimensione**: obiettivo indicativo sotto gli 80 MB per installer, da misurare. Il runtime Node è la parte più grande.

### 13.3 Pacchetti

- **Windows (x64)**:
  - installer Inno Setup, installazione per utente senza diritti di amministratore, in `%LOCALAPPDATA%\Programs\NB WMS`;
  - dati in `%APPDATA%\NB WMS`;
  - collegamenti nel menu Start, disinstallazione che chiede se tenere i dati;
  - richiesta del firewall solo se si attiva la LAN.
- **macOS (Apple Silicon e Intel)**:
  - `.dmg` con `NB WMS.app` che contiene l'eseguibile SEA;
  - dati in `~/Library/Application Support/NB WMS`;
  - universal binary o due pacchetti: l'agente verifica cosa è fattibile con SEA.
- **Firma**:
  - macOS: Developer ID, notarizzazione e stapling;
  - Windows: firma Authenticode.
  Senza firma, Gatekeeper blocca l'apertura e SmartScreen mostra avvisi: il cliente non riuscirebbe a installare "in completa autonomia". Servono i certificati del committente (D-06).
- **Build**: tramite CI su runner macOS e Windows reali, perché ogni piattaforma va compilata e firmata sul proprio sistema. Si producono anche checksum SHA-256.
- **Aggiornamenti**: in v1 si fanno manualmente con un nuovo installer, che migra il database all'avvio con backup automatico prima della migrazione. Un controllo "è disponibile una nuova versione" è facoltativo.
- **Backup**: copia del file SQLite con l'API di backup, pianificata ogni giorno e anche manuale; ripristino da Impostazioni.

### 13.4 Modalità server

Lo stesso eseguibile, con `nbwms serve --config config.yaml`, avvia l'edizione server con MySQL/MariaDB e HTTPS. In alternativa si usa un'immagine container. Sono documentati il servizio systemd e il servizio Windows.

---

## 14. Problemi noti nei materiali esistenti (da non replicare)

**SQL v2**

1. `UNIQUE (id_seriale)` su `UNITA_LOGISTICA_CONTENUTO` impedisce che lo stesso seriale ricompaia in un carico successivo. È proprio il caso del rientro. Nella v3 è corretto a `(id_ul, id_unita_prodotto)`.
2. Doppio contatore `quantita_ricevuta` su `RIGA_DDT_FORNITORE` e su `CARICO_RIGA_DDT`: due fonti di verità che divergono. Nella v3 la fonte è `RICEVIMENTO_RIGA` e c'è un'unica cache.
3. `CHECK (quantita_ricevuta <= quantita_prevista)` fa fallire la transazione in caso di eccedenza e si perde l'evento. Nella v3 l'eccedenza è un'anomalia gestita dal motore.
4. `id_carico NOT NULL` in `EVENTO_SCANSIONE_WMS` e `ANOMALIA_WMS` rende impossibile scansionare o segnalare fuori da un carico (inventario, prelievo, rientro al banco).
5. `CODICE_ARTICOLO.codice` univoco a livello globale: due fornitori con lo stesso codice interno vanno in conflitto.
6. Nessuna separazione tra fisico e disponibile, nessun registro con causali generiche, nessuna identità permanente dell'esemplare, uscita merce non modellata.
7. `ENUM` specifici di MySQL: non portabili e non configurabili.
8. "Compatibilità MariaDB 10.6+": la linea 10.6 è a fine supporto (luglio 2026), come MySQL 8.0 (aprile 2026). Va indicato MariaDB 10.11 / 11.4 LTS o MySQL 8.4 LTS. Da verificare al momento del rilascio.

**Prototipo HTML v3**

9. Due flussi di ricezione paralleli: la scheda "Arrivi e smistamento" (`confRic`) incrementa la giacenza subito, saltando il controllo; la scheda "Ricezione barcode WMS" no. Ne va tenuto uno solo, il secondo.
10. `wmsConfirmDecision` accredita sempre `Centrale`, anche per un carico destinato a un'altra sede (R-19).
11. Le rettifiche di inventario (`rettifica`) e la chiusura dell'assemblaggio (`seriali`) modificano la giacenza direttamente, senza movimento.
12. Password fisse nel codice (`nb2026`, `cliente`), dati in `localStorage`, nessuna concorrenza reale.
13. Font caricati da Google Fonts: un'app offline deve incorporarli.
14. Titolo "v2" nel file v3; versione dello stato salvato incoerente (seed `ver:11`, poi forzata a `10`).
15. Il prototipo ha 4 sedi (Centrale + 3), il committente ne indica 3 (D-02).
16. Utenti: il prototipo ha 3 addetti e 1 tecnico, la realtà è 2 tecnici (C-14).
17. In Impostazioni › Installazione il prototipo cita PostgreSQL, mentre lo schema è MySQL/MariaDB.

**Documenti**

18. L'ODT prima propone un modulo resi con 12 causali `RETURN_*`, poi lo esclude. Il committente ha deciso: causali generiche, modulo resi facoltativo (C-01, C-02).

---

## 15. Priorità e milestone

L'ordine è pensato per avere presto qualcosa di provabile e per arrivare pronti agli inventari.

| M | Contenuto | Uscita verificabile |
|---|---|---|
| M0 | Repository, CI, dominio vuoto, migrazioni su SQLite e MySQL, test di parità degli adattatori | pipeline verde su macOS, Windows e Linux |
| M1 | Ledger, saldi, riserve, ubicazioni, `V_DISPONIBILITA`, audit | test R-20, R-21, R-22, R-36, R-38 |
| M2 | Ricezione Multi-DDT completa con controllo (M01, M02) | scenari S01–S12 |
| M3 | **Inventari** (M06) ed esportazioni base | S13–S15; idealmente prima del primo inventario utile del committente (D-07) |
| M4 | Prelievo, DDT in uscita, trasferimenti (M05, M09) | S16–S18 |
| M5 | Terminali PWA offline, profili dei lettori, etichette (M10, M11) | S19, test della pagina "Prova lettore" |
| M6 | MCP (M13), cruscotto (M12), riordino (M07), baie (M08) | scenari eseguiti da un agente via MCP |
| M7 | Packaging desktop, prima configurazione, tutorial e scenari (M16), firma | installer funzionanti su macchine pulite |
| M8 | Edizione server, migrazione dal CRM esistente, collaudo finale | checklist §16 al completo |

---

## 16. Scenari di collaudo

Dal PDF, con aggiunte. Ogni scenario diventa un test e2e e uno scenario del tutorial.

- S01 Mezzo con 10 DDT diversi, scansione in ordine casuale.
- S02 DDT ripartito su due mezzi.
- S03 Stesso articolo in più DDT: scelta assistita.
- S04 Pallet con merce di più DDT.
- S05 Scansione ripetuta dello stesso collo.
- S06 Due operatori sullo stesso collo nello stesso istante.
- S07 Ricezione senza DDT e poi DDT tardivo, con riconciliazione.
- S08 Merce mancante, eccedente o danneggiata.
- S09 Chiusura del carico bloccata, poi chiusura con riserva autorizzata.
- S10 Documento duplicato.
- S11 Controllo: rilascio, blocco con nota, destinazione verso un ordine cliente.
- S12 Rientro di un esemplare venduto: stesso barcode, nessun nuovo prodotto, campo proprietà facoltativo, non funzionante → bloccato.
- S13 Inventario annuale con conta cieca e doppia conta.
- S14 Inventario ciclico per ubicazione con movimenti durante la conta.
- S15 Approvazione delle differenze con rettifiche e report.
- S16 Prelievo guidato di un ordine con un seriale obbligatorio, poi mancanza in ubicazione.
- S17 Emissione del DDT di vendita (numerazione senza buchi con due emissioni contemporanee), annullo e riemissione.
- S18 Trasferimento tra sedi con transito e controllo all'arrivo.
- S19 Interruzione della rete sul terminale: 50 scansioni offline, sincronizzazione, un conflitto.
- S20 Riordino: proposta, approvazione, ordine fornitore o trasferimento.
- S21 Webhook o evento duplicato e API non disponibile con nuovi tentativi.
- S22 Riconciliazione notturna dei saldi: un saldo alterato a mano viene rilevato.
- S23 Stampa etichetta ZPL su stampante di rete e fallback PDF.
- S24 Un agente MCP esegue S01 dall'inizio alla fine con un token limitato; un tentativo di `wms_emit_ddt` senza `confirm` viene rifiutato.

---

## 17. Glossario

- **Carico**: l'arrivo fisico di un mezzo.
- **DDT**: documento di trasporto.
- **ASN**: avviso elettronico di spedizione.
- **SSCC**: codice GS1 di 18 cifre di un'unità logistica.
- **GTIN/EAN**: codice del tipo di prodotto.
- **HID**: lettore che si comporta come una tastiera.
- **Cross-docking**: passaggio diretto dall'ingresso all'uscita.
- **Conta cieca**: conta senza vedere la quantità attesa.
- **Ledger**: registro immutabile dei movimenti.
- **Idempotenza**: ripetere la stessa richiesta non produce effetti doppi.
- **SEA**: eseguibile singolo di Node.js.
- **PWA**: app web installabile.
- **MCP**: protocollo con cui un agente AI usa strumenti esterni.
